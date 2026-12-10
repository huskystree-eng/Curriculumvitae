/**
 * Intermediario entre la app "Currículum fácil" y la API de Gemini.
 * La clave NO va en la página: se guarda en las "Propiedades del script"
 * con el nombre GEMINI_API_KEY.
 */

// Si Google cambia el nombre del modelo, copia el nombre actual desde AI Studio.
const MODEL = "gemini-flash-latest";
const MAX_PROMPT_CHARS = 6000;   // largo máximo de cada pedido
const DAILY_LIMIT = 300;         // pedidos por día para TODA la app (protege tu cuota gratuita)

function doPost(e) {
  try {
    const props = PropertiesService.getScriptProperties();
    const key = props.getProperty("GEMINI_API_KEY");
    if (!key) return out({ error: "not_configured" });

    const body = JSON.parse((e.postData && e.postData.contents) || "{}");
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
          generationConfig: { temperature: 0.6, maxOutputTokens: 2000 }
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

// Cuenta los pedidos del día (UTC) y corta al llegar al límite.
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
