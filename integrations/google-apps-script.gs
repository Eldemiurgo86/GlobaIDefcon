/**
 * Historial del monitor en Google Sheets + alerta por Gmail cuando el nivel empeora.
 *
 * Instalación:
 * 1. Crea una hoja de cálculo nueva y abre Extensiones > Apps Script.
 * 2. Pega este archivo y guarda.
 * 3. En Configuración del proyecto > Propiedades del script, añade:
 *      TOKEN        la misma cadena que pondrás en SHEETS_WEBHOOK_TOKEN
 *      ALERT_EMAIL  el correo que recibe las alertas (opcional)
 * 4. Implementar > Nueva implementación > Aplicación web.
 *      Ejecutar como: yo. Quién tiene acceso: cualquier usuario.
 * 5. Copia la URL que termina en /exec en SHEETS_WEBHOOK_URL.
 *
 * El acceso "cualquier usuario" es necesario para que el servidor pueda llamar a la URL;
 * sin el TOKEN correcto el script no lee ni escribe nada.
 */

var SHEET_NAME = 'Historial';
var HEADERS = ['time', 'level', 'conflicts', 'critical', 'fires', 'co2', 'summary', 'rationale'];

function doPost(e) {
  var body = JSON.parse(e.postData.contents);
  if (!isAuthorized(body.token)) return json({ error: 'unauthorized' });

  var entry = body.entry || {};
  sheet().appendRow(HEADERS.map(function (key) {
    return entry[key] === undefined || entry[key] === null ? '' : entry[key];
  }));

  if (body.escalated) sendAlert(entry, body.previousLevel);
  return json({ ok: true });
}

function doGet(e) {
  if (!isAuthorized(e.parameter.token)) return json({ error: 'unauthorized' });
  var limit = Math.min(500, Math.max(1, Number(e.parameter.limit) || 168));
  var sh = sheet();
  var rows = sh.getLastRow() - 1;
  if (rows < 1) return json({ entries: [] });

  var count = Math.min(limit, rows);
  var values = sh.getRange(sh.getLastRow() - count + 1, 1, count, HEADERS.length).getValues();
  var entries = values.map(function (row) {
    var entry = {};
    HEADERS.forEach(function (key, i) {
      entry[key] = row[i] instanceof Date ? row[i].toISOString() : row[i];
    });
    return entry;
  });
  return json({ entries: entries });
}

function sendAlert(entry, previousLevel) {
  var to = PropertiesService.getScriptProperties().getProperty('ALERT_EMAIL');
  if (!to) return;
  MailApp.sendEmail({
    to: to,
    subject: 'Monitor DEFCON: el nivel estimado pasa de ' + previousLevel + ' a ' + entry.level,
    body:
      'Nivel estimado: ' + entry.level + ' (antes ' + previousLevel + ')\n' +
      'Hora: ' + entry.time + '\n' +
      'Conflictos activos: ' + entry.conflicts + ' (' + entry.critical + ' críticos)\n\n' +
      'Motivo: ' + entry.rationale + '\n\n' +
      'Resumen: ' + entry.summary + '\n\n' +
      'Estimación generada por IA, no es un nivel oficial.'
  });
}

function isAuthorized(token) {
  var expected = PropertiesService.getScriptProperties().getProperty('TOKEN');
  return Boolean(expected) && token === expected;
}

function sheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
  }
  return sh;
}

function json(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
