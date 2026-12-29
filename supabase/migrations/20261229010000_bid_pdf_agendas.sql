/*
# Meeting agendas: early signals and PDF reading

- bid_leads.stage: 'open' (a bid is out) or 'upcoming' (an agenda or minutes say the agency will seek bids or quotes, no
  bid yet). Early signals show up weeks before the legal notice. stage_changed_at records when a signal became a real bid.
- bid_watch_pages.read_pdfs: also read each new agenda or minutes PDF linked from a watched page.
- bid_documents: the PDFs already read, so each is read once (office can see the log, only the server writes it).
- import_bid_leads(): understands the stage. An early signal merges only into a bid that is still live, and a real bid
  upgrades the earlier signal instead of creating a duplicate.
*/

ALTER TABLE bid_leads ADD COLUMN IF NOT EXISTS stage text NOT NULL DEFAULT 'open';
ALTER TABLE bid_leads ADD COLUMN IF NOT EXISTS stage_changed_at timestamptz NOT NULL DEFAULT now();
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.bid_leads'::regclass AND conname = 'bid_leads_stage_check') THEN
    ALTER TABLE bid_leads ADD CONSTRAINT bid_leads_stage_check CHECK (stage IN ('open', 'upcoming'));
  END IF;
END $$;

ALTER TABLE bid_watch_pages ADD COLUMN IF NOT EXISTS read_pdfs boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS bid_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id uuid REFERENCES bid_watch_pages(id) ON DELETE CASCADE,
  url text NOT NULL UNIQUE,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (status IN ('read', 'skipped', 'error')),
  found int NOT NULL DEFAULT 0,
  note text
);
ALTER TABLE bid_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bid_documents FROM anon, authenticated;
GRANT SELECT ON bid_documents TO authenticated;
DROP POLICY IF EXISTS bid_documents_read ON bid_documents;
CREATE POLICY bid_documents_read ON bid_documents FOR SELECT TO authenticated USING (ff_role() = 'office');

-- Agency names: also treat "Twp" / "Tp" as "Township" and "Boro" as "Borough", so "Beaver Twp Fire Dept" and
-- "Beaver Township Fire Department" are the same agency. "City of X" and "X Fire Department" still stay different.
CREATE OR REPLACE FUNCTION public.bid_norm_agency(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(
    NULLIF(btrim(regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p, '')), '&', ' and ', 'g'), '[^a-z0-9 ]', ' ', 'g'),
                         '\m(twp|twsp|tp)\M', 'township', 'g'),
          '\m(boro)\M', 'borough', 'g'),
        '\m(fire|department|dept|district|volunteer|vol|company|co|vfd|fd|rescue|ems|association|inc|the|of|and)\M', ' ', 'g'),
      '\s+', ' ', 'g')), ''),
    btrim(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', ' ', 'g'))) $$;

CREATE OR REPLACE FUNCTION public.import_bid_leads(p_leads jsonb, p_mark_sample boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  e jsonb; idx int := 0;
  v_ins int := 0; v_merged int := 0; v_skipped int := 0; v_errors jsonb := '[]'::jsonb;
  v_agency text; v_state text; v_county text; v_city text; v_sol text; v_due date; v_summary text;
  v_items jsonb; v_sources jsonb; v_cats text[]; v_grant boolean; v_id uuid; v_stage text;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' AND ff_role() IS NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_leads) <> 'array' THEN RAISE EXCEPTION 'Expected a JSON array of leads'; END IF;
  IF jsonb_array_length(p_leads) > 500 THEN RAISE EXCEPTION 'Import at most 500 leads at a time'; END IF;

  FOR e IN SELECT * FROM jsonb_array_elements(p_leads) LOOP
    idx := idx + 1;
    BEGIN
      v_agency := left(NULLIF(btrim(e->>'agency_name'), ''), 200);
      v_state := bid_norm_state(e->>'state');
      IF v_agency IS NULL OR v_state IS NULL THEN
        v_skipped := v_skipped + 1;
        v_errors := v_errors || jsonb_build_object('index', idx, 'error', 'agency_name and state are required');
        CONTINUE;
      END IF;
      v_county := bid_norm_county(e->>'county');
      v_city := left(NULLIF(btrim(e->>'city'), ''), 120);
      v_sol := left(NULLIF(btrim(e->>'solicitation_number'), ''), 120);
      v_due := NULLIF(e->>'due_date', '')::date;
      v_summary := left(coalesce(e->>'summary', ''), 4000);
      v_grant := coalesce((e->>'grant_funded')::boolean, false);
      v_items := CASE WHEN jsonb_typeof(e->'items') = 'array' THEN e->'items' ELSE '[]'::jsonb END;
      v_sources := coalesce((SELECT jsonb_agg(s) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(e->'sources') = 'array' THEN e->'sources' ELSE '[]'::jsonb END) s
                             WHERE s->>'url' ~* '^https?://'), '[]'::jsonb);
      v_cats := bid_categories(v_items, v_summary);
      v_stage := CASE WHEN e->>'stage' = 'upcoming' THEN 'upcoming' ELSE 'open' END;

      SELECT l.id INTO v_id FROM bid_leads l
      WHERE l.state = v_state AND (
        (v_sol IS NOT NULL AND bid_norm_alnum(l.solicitation_number) = bid_norm_alnum(v_sol))
        OR (bid_norm_agency(l.agency_name) = bid_norm_agency(v_agency)
            -- an early signal (no solicitation number, usually no due date) may only join a bid that is still live,
            -- never last year's closed one
            AND (v_stage = 'open' OR ((l.due_date IS NULL OR l.due_date >= current_date) AND l.status <> 'Passed'))
            AND (l.due_date IS NULL OR v_due IS NULL OR abs(l.due_date - v_due) <= 3)
            AND (l.categories && v_cats OR cardinality(l.categories) = 0 OR cardinality(v_cats) = 0))
      )
      ORDER BY (v_sol IS NOT NULL AND bid_norm_alnum(l.solicitation_number) = bid_norm_alnum(v_sol)) DESC, l.first_seen_at
      LIMIT 1;

      IF v_id IS NOT NULL THEN
        UPDATE bid_leads l SET
          city = coalesce(l.city, v_city),
          county = coalesce(l.county, v_county),
          solicitation_number = coalesce(l.solicitation_number, v_sol),
          due_date = coalesce(l.due_date, v_due),
          grant_funded = l.grant_funded OR v_grant,
          summary = CASE WHEN length(v_summary) > length(l.summary) THEN v_summary ELSE l.summary END,
          items = (SELECT coalesce(jsonb_agg(x.j ORDER BY x.ord), '[]'::jsonb) FROM (
                     SELECT DISTINCT ON (lower(coalesce(u.j->>'item_name', u.j::text))) u.j, u.ord FROM (
                       SELECT j, 1 AS ord FROM jsonb_array_elements(l.items) j
                       UNION ALL SELECT j, 2 FROM jsonb_array_elements(v_items) j) u
                     ORDER BY lower(coalesce(u.j->>'item_name', u.j::text)), u.ord) x),
          sources = (SELECT coalesce(jsonb_agg(x.j ORDER BY x.ord), '[]'::jsonb) FROM (
                     SELECT DISTINCT ON (lower(coalesce(u.j->>'url', u.j::text))) u.j, u.ord FROM (
                       SELECT j, 1 AS ord FROM jsonb_array_elements(l.sources) j
                       UNION ALL SELECT j, 2 FROM jsonb_array_elements(v_sources) j) u
                     ORDER BY lower(coalesce(u.j->>'url', u.j::text)), u.ord) x),
          categories = (SELECT array_agg(DISTINCT c) FROM unnest(l.categories || v_cats) c WHERE c <> 'Other' OR cardinality(l.categories || v_cats) = 1),
          -- when the real bid appears for an earlier signal, the lead becomes an open bid (and counts as news again)
          stage = CASE WHEN l.stage = 'upcoming' AND v_stage = 'open' THEN 'open' ELSE l.stage END,
          stage_changed_at = CASE WHEN l.stage = 'upcoming' AND v_stage = 'open' THEN now() ELSE l.stage_changed_at END,
          last_seen_at = now()
        WHERE l.id = v_id;
        v_merged := v_merged + 1;
      ELSE
        INSERT INTO bid_leads (agency_name, city, county, state, solicitation_number, due_date, grant_funded, summary,
                               items, sources, categories, is_sample, stage)
        VALUES (v_agency, v_city, v_county, v_state, v_sol, v_due, v_grant, v_summary, v_items, v_sources, v_cats, p_mark_sample, v_stage);
        v_ins := v_ins + 1;
      END IF;
    EXCEPTION WHEN others THEN
      v_skipped := v_skipped + 1;
      v_errors := v_errors || jsonb_build_object('index', idx, 'error', SQLERRM);
    END;
  END LOOP;

  RETURN jsonb_build_object('inserted', v_ins, 'merged', v_merged, 'skipped', v_skipped, 'errors', v_errors);
END $$;
