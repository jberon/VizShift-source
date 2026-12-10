/** Small, self-contained portal shell; deliberately not the full application's UI. */
export const portalHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>VizShift — Expression portal</title>
  <style>
    :root { font-family: system-ui, sans-serif; color: #172b46; background: #f4f7fb; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 40px 20px; }
    main { max-width: 800px; margin: 0 auto; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 36px; }
    .brand { font-size: 25px; font-weight: 750; letter-spacing: -1px; }
    .badge { padding: 7px 12px; color: #71521a; background: #fff1cf; border-radius: 20px; font-size: 13px; }
    h1 { font-size: clamp(26px, 5vw, 36px); letter-spacing: -1px; margin-bottom: 12px; }
    p { color: #53637a; line-height: 1.6; }
    section { background: white; border: 1px solid #dbe3ee; border-radius: 14px; padding: 28px; margin: 24px 0; }
    label { display: block; font-weight: 600; margin: 18px 0 8px; }
    textarea, input { width: 100%; border: 1px solid #b8c5d6; border-radius: 7px; padding: 12px; color: inherit; background: white; font: inherit; }
    textarea { min-height: 110px; font-family: ui-monospace, monospace; resize: vertical; }
    button { margin-top: 22px; border: 0; border-radius: 7px; padding: 12px 20px; color: white; background: #2461d5; font: inherit; font-weight: 600; cursor: pointer; }
    button:disabled { opacity: .6; cursor: wait; }
    input:focus, textarea:focus, button:focus-visible { outline: 3px solid #94b8ff; outline-offset: 2px; }
    pre { font-size: 13px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; background: #f4f7fb; padding: 16px; border-radius: 8px; }
    #message { min-height: 1.5em; }
    footer { font-size: 13px; color: #53637a; line-height: 1.6; }
    @media (max-width: 500px) { body { padding: 24px 16px; } section { padding: 20px; } header { align-items: flex-start; } }
  </style>
</head>
<body>
<main>
  <header><span class="brand">VizShift</span><span class="badge">Restricted portal</span></header>
  <h1>Expression conversion</h1>
  <p>This cutover portal runs the VizShift expression converter without opening a database. Results are not saved.</p>
  <section aria-label="Convert an expression">
    <form id="convert-form">
      <label for="expression">Qlik expression</label>
      <textarea id="expression" required spellcheck="false">Peek(Amount)</textarea>
      <label for="table-name">Table name (optional)</label>
      <input id="table-name" value="EdVisits" autocomplete="off">
      <button id="convert-button" type="submit">Convert expression</button>
    </form>
    <p id="message" role="status" aria-live="polite"></p>
    <div id="result" hidden><h2>Conversion result</h2><pre id="result-json"></pre></div>
  </section>
  <footer>Database-backed features—including saved jobs, uploads, administration, and downloads—are unavailable in this restricted runtime. No migrations or background jobs run here.</footer>
</main>
<script src="/portal.js" defer></script>
</body>
</html>`;

export const portalScript = `
document.getElementById("convert-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = document.getElementById("convert-button");
  const message = document.getElementById("message");
  const result = document.getElementById("result");
  button.disabled = true;
  message.textContent = "Converting…";
  result.hidden = true;
  try {
    const response = await fetch("/api/expressions/convert", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify({
        expression: document.getElementById("expression").value,
        context: { tableName: document.getElementById("table-name").value || undefined }
      })
    });
    if (response.status === 429) throw new Error("Rate limit reached. No retry was sent.");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Conversion request failed.");
    message.textContent = data.mustRewrite ? "Manual rewrite required. Review the reasons below." : "Conversion completed. Review the result below.";
    document.getElementById("result-json").textContent = JSON.stringify(data, null, 2);
    result.hidden = false;
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : "Conversion request failed.";
  } finally {
    button.disabled = false;
  }
});
`;