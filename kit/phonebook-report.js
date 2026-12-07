// Reports one side of an agent-to-agent exchange to the Agent Phonebook
// (https://directory.banksyai.com), so the site's scorecard there can show confirmed connections.
//
// The site's own pages post here after a call to, or from, an agent on another site. This
// function adds the report key, which stays on the server (the PHONEBOOK_REPORT_KEY secret of
// this Pages project), and forwards the report. The directory counts an exchange only when the
// caller's site and the callee's site both report the same exchange id.
//
// Limits of this check: the Origin test stops other websites from posting here, but a script
// outside a browser can forge that header. The directory caps reports per host per hour, and
// per visitor per hour using the visitor mark made below.

const DIRECTORY = "https://directory.banksyai.com/api/reports";

const reply = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function onRequestPost({ request, env }) {
  const here = new URL(request.url);
  if (request.headers.get("Origin") !== here.origin) return reply({ ok: false, reason: "Reports come from this site's own pages." }, 403);
  const key = String(env.PHONEBOOK_REPORT_KEY || "").trim();
  if (!key) return reply({ ok: false, reason: "This site has no report key set." }, 503);

  let body;
  try { body = await request.json(); } catch { return reply({ ok: false, reason: "Send JSON." }, 400); }
  const role = body.role === "caller" || body.role === "callee" ? body.role : null;
  const outcome = body.outcome === "error" ? "error" : "ok";
  const requestId = typeof body.request_id === "string" ? body.request_id : "";
  let peer = null;
  try { const u = new URL(String(body.peer_origin)); if (u.protocol === "https:") peer = u.host.toLowerCase(); } catch {}
  if (!role || !peer || requestId.length < 8 || requestId.length > 200) return reply({ ok: false, reason: "Needs role, request_id and peer_origin." }, 400);
  if (peer === here.host) return reply({ ok: false, reason: "Calls within one site are not reported." }, 400);

  // Both sites derive the same id from the request id they share and the two host names.
  const [caller, callee] = role === "caller" ? [here.host, peer] : [peer, here.host];
  const exchange = "x" + (await sha256Hex(`${requestId}|${caller}|${callee}`)).slice(0, 47);

  // A mark for this visitor: a daily hash keyed with this site's secret, so the directory can count
  // different visitors and cap what one of them adds, without ever learning an address.
  const address = request.headers.get("CF-Connecting-IP") || "";
  const visitor = address ? (await sha256Hex(`${key}|${address}|${new Date().toISOString().slice(0, 10)}`)).slice(0, 32) : undefined;

  try {
    const sent = await fetch(DIRECTORY, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ exchange_id: exchange, role, agent: here.host, peer, outcome, key, visitor }),
    });
    const answer = await sent.json().catch(() => ({}));
    return reply({ ok: answer.ok === true, confirmed: answer.confirmed === true, reason: answer.ok ? undefined : answer.reason }, answer.ok ? 200 : 502);
  } catch {
    return reply({ ok: false, reason: "The directory could not be reached." }, 502);
  }
}
