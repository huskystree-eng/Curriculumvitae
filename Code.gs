/**
 * Intermediario de "Currículum fácil":
 *  1) conecta la app con Gemini (la clave se guarda en las Propiedades del script),
 *  2) lleva el contador de visitas y de PDF guardados.
 * La clave NO va en la página: se guarda con el nombre GEMINI_API_KEY.
 */

// Si Google cambia el nombre del modelo, copia el nombre actual desde AI Studio.
const MODEL = "gemini-flash-lite-latest";
const MAX_PROMPT_CHARS = 6000;   // largo máximo de cada pedido
const DAILY_LIMIT = 300;         // pedidos de IA por día para TODA la app
const TZ = "America/Argentina/Buenos_Aires";

// Abrir la URL /exec en el navegador muestra los números del contador.
function doGet(e) {
  return out(Object.assign({ ok: true }, countStat("stats")));
}

function doPost(e) {
  try {
    const body = JSON.parse((e.postData && e.postData.contents) || "{}");

    // --- Contador (no necesita clave de Gemini) ---
    if (body.action === "visit" || body.action === "pdf" || body.action === "stats") {
      return out(countStat(body.action));
    }

    // --- IA con Gemini ---
    const props = PropertiesService.getScriptProperties();
    const key = props.getProperty("GEMINI_API_KEY");
    if (!key) return out({ error: "not_configured" });

    const prompt = String(body.prompt || "");
    if (!prompt || prompt.length > MAX_PROMPT_CHARS) return out({ error: "bad_request" });

    if (!takeSlot(props)) return out({ error: "rate_limited" });

    const res = UrlFetchApp.fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent",
      {
        method: "post",
        contentType: "application/json",
        headers: { "x-goog-api-key": key },
        payload: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.6, maxOutputTokens: 600 }
        }),
        muteHttpExceptions: true
      }
    );

    const code = res.getResponseCode();
    if (code === 429) return out({ error: "rate_limited" });
    if (code !== 200) return out({ error: "upstream_" + code });

    const data = JSON.parse(res.getContentText());
    const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
    const text = parts.map(function (p) { return p.text || ""; }).join("").trim();
    return out({ text: text });
  } catch (err) {
    return out({ error: "server_error" });
  }
}

// Suma una visita ("visit") o un PDF guardado ("pdf") y devuelve los totales.
function countStat(action) {
  const props = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const today = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
    let visits = Number(props.getProperty("visits") || 0);
    let pdfs = Number(props.getProperty("pdfs") || 0);
    let tday = props.getProperty("vday") === today ? Number(props.getProperty("vtoday") || 0) : 0;
    if (action === "visit") {
      visits++; tday++;
      props.setProperties({ visits: String(visits), vday: today, vtoday: String(tday) });
    } else if (action === "pdf") {
      pdfs++;
      props.setProperty("pdfs", String(pdfs));
    }
    return { visits: visits, today: tday, pdfs: pdfs };
  } finally {
    lock.releaseLock();
  }
}

// Cuenta los pedidos de IA del día (UTC) y corta al llegar al límite.
function takeSlot(props) {
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const today = Utilities.formatDate(new Date(), "UTC", "yyyy-MM-dd");
    const used = props.getProperty("day") === today ? Number(props.getProperty("count") || 0) : 0;
    if (used >= DAILY_LIMIT) return false;
    props.setProperties({ day: today, count: String(used + 1) });
    return true;
  } finally {
    lock.releaseLock();
  }
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
