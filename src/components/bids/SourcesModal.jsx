import React, { useCallback, useEffect, useState } from 'react';
import { STATE_NAMES, SERVICE_STATES, safeUrl, NEWS_PORTALS, ALERT_KEYWORDS, countiesFor, allowRuleFor, addAllowedSender } from './bidUtils';

const input = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-red-500 focus:border-transparent';
const label = 'block text-xs font-semibold text-gray-600 mb-1';
const EMPTY = { name: '', url: '', state: 'OH', county: '', read_pdfs: false };

const Dot = ({ ok, children }) => (
  <span className={`inline-flex items-center gap-1.5 text-xs ${ok ? 'text-emerald-700' : 'text-amber-700'}`}>
    <span aria-hidden="true" className={`w-2 h-2 rounded-full ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`} />{children}
  </span>
);

const CopyBox = ({ id, label: text, value }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the text is selectable anyway */ }
  };
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label htmlFor={id} className="text-xs font-semibold text-gray-600">{text}</label>
        <button type="button" onClick={copy} className="text-xs font-semibold text-red-700 hover:underline">{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <textarea id={id} readOnly rows={2} value={value} onFocus={(e) => e.target.select()} className="w-full px-3 py-2 border border-gray-200 bg-gray-50 rounded-lg text-xs" />
    </div>
  );
};

const summarize = (r) => {
  const bits = [];
  const sam = r.report?.sam; const pg = r.report?.pages; const em = r.report?.email;
  if (sam) bits.push(sam.skipped ? `SAM.gov skipped (${sam.reason})` : sam.ok === false ? `SAM.gov problem: ${sam.error}` : `SAM.gov: ${sam.matched ?? 0} matching notices (${sam.inserted ?? 0} new)`);
  if (pg) bits.push(pg.ok === false ? `Pages problem: ${pg.error}` : `Pages: ${pg.checked} checked, ${pg.found} bids found (${pg.inserted} new)${pg.problems ? `, ${pg.problems} need attention` : ''}${pg.remaining ? `, ${pg.remaining} left for next run` : ''}`);
  if (em) bits.push(em.ok === false ? `Emails problem: ${em.error}` : `Emails: ${em.processed} read, ${em.found} bids found${em.waiting ? `, ${em.waiting} waiting` : ''}`);
  return bits.join(' · ');
};

const SourcesModal = ({ bids, onClose }) => {
  const [status, setStatus] = useState(null);
  const [pages, setPages] = useState([]);
  const [inbox, setInbox] = useState([]);
  const [ignored, setIgnored] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [sam, setSam] = useState({ enabled: bids.settings.sam_enabled !== 'false', keywords: bids.settings.sam_keywords ?? '' });
  const [mail, setMail] = useState({ address: bids.settings.inbound_address ?? '', senders: bids.settings.email_senders ?? '' });
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);

  const refresh = useCallback(async () => {
    const [st, pg, ib, ig] = await Promise.allSettled([bids.getFinderStatus(), bids.loadPages(), bids.loadInbox(), bids.loadIgnoredSenders()]);
    if (st.status === 'fulfilled') setStatus(st.value); else setStatus({ error: st.reason?.message || 'Could not reach the finder.' });
    if (pg.status === 'fulfilled') setPages(pg.value);
    if (ib.status === 'fulfilled') setInbox(ib.value);
    if (ig.status === 'fulfilled') setIgnored(ig.value);
  }, [bids]);
  useEffect(() => { refresh(); }, [refresh]);

  const run = async (key, fn, ok) => {
    setBusy(key); setMsg(null);
    try { const r = await fn(); setMsg({ ok: true, text: ok ? ok(r) : 'Done.' }); await refresh(); return r; }
    catch (e) { setMsg({ ok: false, text: e.message || 'That did not work.' }); }
    finally { setBusy(''); }
  };

  const addPage = async (e) => {
    e.preventDefault();
    if (!safeUrl(form.url.trim())) return setMsg({ ok: false, text: 'The link must start with http:// or https://' });
    const r = await run('add', () => bids.addPage({ name: form.name.trim(), url: form.url.trim(), state: form.state, county: form.county.trim() || null, read_pdfs: form.read_pdfs }), () => 'Page added. It is read on the next daily run, or click Check now.');
    if (r !== undefined) setForm(EMPTY);
  };
  const allowSender = (sender) => {
    const rule = allowRuleFor(sender);
    if (!rule) return;
    const senders = addAllowedSender(mail.senders, rule);
    return run(`allow${sender}`, async () => { await bids.saveSettings({ email_senders: senders }); setMail((m) => ({ ...m, senders })); },
      () => `Now reading mail from ${rule}. The email that was turned away wasn't saved; the next alert from them will be.`);
  };
  const saveSettings = () => run('save', () => bids.saveSettings({
    sam_enabled: sam.enabled, sam_keywords: sam.keywords.trim(), inbound_address: mail.address.trim(), email_senders: mail.senders.trim(),
  }), () => 'Saved.');

  return (
    <div className="fixed inset-0 z-50 bg-gray-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Bid sources">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[92vh] overflow-y-auto">
        <div className="sticky top-0 bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between z-10">
          <div>
            <h3 className="text-lg font-bold text-gray-900">Bid sources</h3>
            <p className="text-xs text-gray-500">Where the board looks for bids by itself every morning.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-gray-500 hover:text-gray-900 text-xl px-2">×</button>
        </div>

        <div className="px-6 py-5 space-y-8">
          {msg && <div role={msg.ok ? 'status' : 'alert'} className={`text-xs p-3 rounded-lg border ${msg.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'}`}>{msg.text}</div>}

          {/* Status */}
          <section aria-label="Status" className="flex flex-wrap items-center gap-x-6 gap-y-2 bg-gray-50 border border-gray-200 rounded-lg px-4 py-3">
            {!status ? <span className="text-xs text-gray-500">Checking…</span> : status.error ? <span role="alert" className="text-xs text-red-700">{status.error}</span> : (
              <>
                <Dot ok={status.ai}>{status.ai ? `AI reading is on (${status.aiUsedToday} of ${status.aiDailyCap} reads used today)` : 'AI reading is off: add the ANTHROPIC_API_KEY secret'}</Dot>
                <Dot ok={status.sam}>{status.sam ? 'SAM.gov key found' : 'SAM.gov is off: add the SAM_API_KEY secret'}</Dot>
                <span className="text-xs text-gray-600">{status.watchedPages} page{status.watchedPages === 1 ? '' : 's'} watched · {status.queuedEmails} email{status.queuedEmails === 1 ? '' : 's'} waiting to be read</span>
              </>
            )}
            <button onClick={() => run('discover', bids.runDiscovery, summarize)} disabled={!!busy} className="ml-auto px-3 py-1.5 bg-gray-900 text-white rounded-lg text-xs font-semibold disabled:opacity-60">
              {busy === 'discover' ? 'Looking…' : 'Look for bids now'}
            </button>
          </section>

          {/* Local news */}
          <section aria-label="Local news">
            <h4 className="text-sm font-bold text-gray-900">Local news (public notices)</h4>
            <p className="text-xs text-gray-500 mt-1 mb-3">Fire departments often only publish a bid as a legal notice in the county paper. Each state's newspaper association runs one website that gathers those notices from newspapers across the state, so three sites cover all 42 counties. The simplest and safest way to watch them is their own email alerts, sent to the address below. No scraping, nothing to keep up to date.</p>
            <ol className="text-xs text-gray-700 list-decimal pl-5 space-y-1 mb-4">
              <li>Set the <strong>alert address</strong> in the Alert emails section below (an address on your domain that reaches this app).</li>
              <li>On each site below, create a free account and save a search with the keywords and counties shown, and choose a daily email alert to that address.</li>
              <li>The first alert from each site will show up under <strong>Turned away</strong> in the Alert emails section. Click <strong>Allow</strong> once, and from then on it is read every morning.</li>
            </ol>
            {!mail.address.trim() && <p role="note" className="text-xs text-amber-700 mb-3">Step 1 first: no alert address is set yet.</p>}
            {mail.address.trim() && <p className="text-xs text-gray-700 mb-3">Send the alerts to: <strong data-testid="alert-address">{mail.address.trim()}</strong></p>}
            <div className="mb-4"><CopyBox id="news-keywords" label="Keywords for every saved search" value={ALERT_KEYWORDS.join(', ')} /></div>
            <div className="grid md:grid-cols-3 gap-3">
              {NEWS_PORTALS.map((p) => (
                <div key={p.state} data-testid="news-portal" className="border border-gray-200 rounded-lg p-3 space-y-2">
                  <div>
                    <a href={p.url} target="_blank" rel="noopener noreferrer" className="text-sm font-bold text-red-700 hover:underline">{p.name}</a>
                    <div className="text-[11px] text-gray-500">{STATE_NAMES[p.state]} · {p.owner}</div>
                  </div>
                  <p className="text-xs text-gray-600">{p.note}</p>
                  <CopyBox id={`news-counties-${p.state}`} label={`Counties (${countiesFor(bids.counties, p.state).length})`} value={countiesFor(bids.counties, p.state).join(', ')} />
                </div>
              ))}
            </div>
            <p className="text-xs text-gray-500 mt-3">Not every local paper posts to its state site, and the sites' features and prices can change, so check what each one offers when you sign up. A notice you spot yourself can always be pasted in with <em>Add / Import → Paste a notice</em>.</p>
          </section>

          {/* Pages */}
          <section aria-label="Watched pages">
            <h4 className="text-sm font-bold text-gray-900">Public pages we watch</h4>
            <p className="text-xs text-gray-500 mt-1 mb-3">Township, city, county and fire-district bid pages. Each is read once a day, only when it changed, and the site's robots.txt rules are respected. Pages that only work with JavaScript can't be read. An address that is itself a PDF (such as a "current agenda" file that is replaced each meeting) is read whenever it changes. For a page that lists agendas, switch on "PDFs" to read each new one.</p>
            {pages.length === 0 ? <p className="text-sm text-gray-400 mb-3">No pages yet.</p> : (
              <div className="overflow-x-auto border border-gray-200 rounded-lg mb-4">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 text-[10px] uppercase tracking-wider text-gray-500"><tr>
                    <th className="text-left px-3 py-2">Page</th><th className="text-left px-3 py-2">Last check</th><th className="px-3 py-2" />
                  </tr></thead>
                  <tbody className="divide-y divide-gray-100">
                    {pages.map((p) => (
                      <tr key={p.id} data-testid="watch-row" className={p.active ? '' : 'opacity-50'}>
                        <td className="px-3 py-2 align-top">
                          <div className="font-semibold text-gray-900">{p.name} <span className="font-normal text-gray-500">· {[p.county && `${p.county} Co.`, p.state].filter(Boolean).join(', ')}</span></div>
                          <a href={safeUrl(p.url) ?? undefined} target="_blank" rel="noopener noreferrer" className="text-red-700 hover:underline break-all">{p.url}</a>
                        </td>
                        <td className="px-3 py-2 align-top text-gray-600">
                          {p.last_checked_at ? <>{new Date(p.last_checked_at).toLocaleString()}<div>{p.last_status}</div></> : 'Not checked yet'}
                        </td>
                        <td className="px-3 py-2 align-top whitespace-nowrap space-x-3 text-right">
                          <button onClick={() => run(`c${p.id}`, () => bids.checkPage(p.id), (r) => `Checked: ${r.pages?.found ?? 0} bids found.`)} disabled={!!busy || !p.active} className="font-semibold text-gray-700 hover:underline disabled:opacity-40">Check now</button>
                          <button onClick={() => run(`f${p.id}`, () => bids.updatePage(p.id, { read_pdfs: !p.read_pdfs }), () => (p.read_pdfs ? 'Agenda PDFs will no longer be read for this page.' : 'Agenda PDFs on this page will be read on the next check.'))} disabled={!!busy} aria-label={`Read agenda PDFs for ${p.name}`} aria-pressed={!!p.read_pdfs} className={`font-semibold hover:underline ${p.read_pdfs ? 'text-blue-700' : 'text-gray-500'}`}>PDFs: {p.read_pdfs ? 'on' : 'off'}</button>
                          <button onClick={() => run(`p${p.id}`, () => bids.updatePage(p.id, { active: !p.active }), () => (p.active ? 'Paused.' : 'Resumed.'))} disabled={!!busy} className="font-semibold text-gray-700 hover:underline">{p.active ? 'Pause' : 'Resume'}</button>
                          <button onClick={() => window.confirm(`Stop watching ${p.name}?`) && run(`d${p.id}`, () => bids.deletePage(p.id), () => 'Removed.')} disabled={!!busy} className="font-semibold text-red-700 hover:underline">Remove</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <form onSubmit={addPage} className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
              <div className="md:col-span-1"><label className={label} htmlFor="w-name">Name *</label><input id="w-name" required className={input} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Stark Twp Fire" /></div>
              <div className="md:col-span-2"><label className={label} htmlFor="w-url">Page address *</label><input id="w-url" required type="url" className={input} value={form.url} onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))} placeholder="https://" /></div>
              <div><label className={label} htmlFor="w-state">State</label>
                <select id="w-state" className={input} value={form.state} onChange={(e) => setForm((f) => ({ ...f, state: e.target.value }))}>{SERVICE_STATES.map((s) => <option key={s} value={s}>{STATE_NAMES[s]}</option>)}</select></div>
              <div><label className={label} htmlFor="w-county">County</label><input id="w-county" className={input} value={form.county} onChange={(e) => setForm((f) => ({ ...f, county: e.target.value }))} placeholder="Stark" /></div>
              <label className="col-span-2 md:col-span-5 flex items-start gap-2 text-xs text-gray-700">
                <input type="checkbox" className="mt-0.5" checked={form.read_pdfs} onChange={(e) => setForm((f) => ({ ...f, read_pdfs: e.target.checked }))} />
                <span><strong>This is a meeting agenda or minutes page: also read the PDFs linked on it.</strong> Each new agenda or minutes PDF is read once, and anything saying the agency will seek bids shows up as an <em>early signal</em>. A PDF costs about three page-reads of the daily AI limit.</span>
              </label>
              <div className="col-span-2 md:col-span-5 flex justify-end"><button type="submit" disabled={!!busy} className="px-4 py-2 bg-red-600 text-white rounded-lg text-sm font-semibold disabled:opacity-60">Add page</button></div>
            </form>
          </section>

          {/* SAM.gov */}
          <section aria-label="SAM.gov">
            <h4 className="text-sm font-bold text-gray-900">SAM.gov (federal bids)</h4>
            <p className="text-xs text-gray-500 mt-1 mb-3">Each morning we look at new federal notices with a place of performance in Ohio, Pennsylvania or West Virginia and keep the ones that mention fire equipment. Few local departments post here, so expect a small number.</p>
            <label className="flex items-center gap-2 text-sm text-gray-700 mb-3"><input type="checkbox" checked={sam.enabled} onChange={(e) => setSam((s) => ({ ...s, enabled: e.target.checked }))} /> Check SAM.gov every day</label>
            <label className={label} htmlFor="sam-kw">Keywords (comma separated)</label>
            <textarea id="sam-kw" rows={2} className={input} value={sam.keywords} onChange={(e) => setSam((s) => ({ ...s, keywords: e.target.value }))} />
          </section>

          {/* Email */}
          <section aria-label="Alert emails">
            <h4 className="text-sm font-bold text-gray-900">Alert emails</h4>
            <p className="text-xs text-gray-500 mt-1 mb-3">Subscribe to bid alerts (BidNet, state portals, newspaper notice sites) using the address below, or forward them to it. Only mail from the senders you list is read; everything else is ignored.</p>
            <div className="grid md:grid-cols-2 gap-3">
              <div><label className={label} htmlFor="m-addr">Alert address (shown to your team)</label><input id="m-addr" className={input} value={mail.address} onChange={(e) => setMail((m) => ({ ...m, address: e.target.value }))} placeholder="bids@yourdomain.com" /></div>
              <div><label className={label} htmlFor="m-senders">Allowed senders (domains or addresses, comma separated)</label><input id="m-senders" className={input} value={mail.senders} onChange={(e) => setMail((m) => ({ ...m, senders: e.target.value }))} placeholder="bidnet.com, you@example.com" /></div>
            </div>
            {!mail.senders.trim() && <p className="text-xs text-amber-700 mt-2">No senders listed, so no alert emails are accepted yet.</p>}
            {ignored.length > 0 && (
              <div className="mt-3" aria-label="Turned away">
                <div className="text-xs font-semibold text-gray-700 mb-1">Turned away (sender not on the list yet)</div>
                <ul className="text-xs text-gray-600 divide-y divide-gray-100 border border-amber-200 bg-amber-50 rounded-lg">
                  {ignored.map((m) => (
                    <li key={m.sender} data-testid="ignored-row" className="px-3 py-2 flex items-center justify-between gap-3">
                      <span className="truncate">{m.sender} <span className="text-gray-400">· {m.subject || '(no subject)'}</span></span>
                      {allowRuleFor(m.sender) && <button onClick={() => allowSender(m.sender)} disabled={!!busy} className="font-semibold text-red-700 hover:underline whitespace-nowrap">Allow {allowRuleFor(m.sender)}</button>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {inbox.length > 0 && (
              <ul className="mt-3 text-xs text-gray-600 divide-y divide-gray-100 border border-gray-200 rounded-lg" aria-label="Recent alert emails">
                {inbox.map((m) => <li key={m.id} className="px-3 py-2 flex justify-between gap-3"><span className="truncate">{m.subject || '(no subject)'} <span className="text-gray-400">· {m.sender}</span></span><span className="whitespace-nowrap">{m.status}{m.status === 'processed' ? ` · ${m.leads_found} bid${m.leads_found === 1 ? '' : 's'}` : ''}</span></li>)}
              </ul>
            )}
          </section>

          <div className="flex justify-end gap-3 border-t border-gray-100 pt-4">
            <button onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-semibold">Close</button>
            <button onClick={saveSettings} disabled={!!busy} className="px-4 py-2 bg-red-600 text-white rounded-lg text-sm font-semibold disabled:opacity-60">Save settings</button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SourcesModal;
