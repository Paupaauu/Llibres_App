/** @OnlyCurrentDoc */
/**
 * LES MEUES LECTURES — backend en Google Apps Script
 * Les dades es guarden en la pestanya "DB" del Google Sheet vinculat a aquest script.
 */

const SHEET_NAME = 'DB';
// L'ordre importa: les columnes noves (resum, estat) van al final per no trencar les dades existents
const HEADERS = ['id', 'titulo', 'autor', 'genero', 'paginas', 'portada',
                 'fechaInicio', 'fechaFin', 'puntuacion', 'notas', 'isbn', 'creado',
                 'resum', 'estat', 'idioma'];

// Opcional: API key de Google Books si la cerca dona errors de quota. Sense key també funciona.
const GOOGLE_BOOKS_API_KEY = '';
// Si l'edició triada no té resum en el seu idioma, tradueix el que trobe a l'idioma de l'edició
const TRANSLATE_SUMMARY = true;
// Model de Gemini per a reconéixer llibres en fotos (la clau va en Propietats del script: GEMINI_API_KEY)
const GEMINI_MODELS = ['gemini-flash-latest', 'gemini-3.8-flash', 'gemini-2.5-flash'];
// URL pública d'una imatge .png per al favicon (vegeu instruccions). Buit = sense favicon.
const FAVICON_URL = 'https://raw.githubusercontent.com/Paupaauu/quiddis-assets/main/lectures-favicon.png';

// Codis d'idioma (Google Books: 2 lletres · Open Library: 3 lletres) -> nom en valencià
const LANGS = {
  es: 'Castellà', spa: 'Castellà', ca: 'Valencià', cat: 'Valencià', en: 'Anglés', eng: 'Anglés',
  it: 'Italià', ita: 'Italià', fr: 'Francés', fre: 'Francés', fra: 'Francés', pt: 'Portugués', por: 'Portugués',
  de: 'Alemany', ger: 'Alemany', deu: 'Alemany', eu: 'Basc', baq: 'Basc', eus: 'Basc', gl: 'Gallec', glg: 'Gallec',
  nl: 'Neerlandés', dut: 'Neerlandés', ru: 'Rus', rus: 'Rus', ja: 'Japonés', jpn: 'Japonés'
};
const LANG3TO2 = { spa: 'es', cat: 'ca', eng: 'en', ita: 'it', fre: 'fr', fra: 'fr', por: 'pt', ger: 'de', deu: 'de',
  baq: 'eu', eus: 'eu', glg: 'gl', dut: 'nl', rus: 'ru', jpn: 'ja' };
function lang2_(code) { code = String(code || '').toLowerCase(); return code.length === 3 ? (LANG3TO2[code] || '') : code.slice(0, 2); }
function langName_(code) { code = String(code || '').toLowerCase(); return LANGS[code] || LANGS[code.slice(0, 2)] || ''; }

const GB = 'https://www.googleapis.com/books/v1/volumes';
const OL = 'https://openlibrary.org';

// Regles per deduir el gènere a partir de les categories (Google Books) o temes (Open Library).
// L'ordre importa: les més específiques primer.
const GENRE_RULES = [
  [/thriller|suspense/i, 'Thriller'],
  [/mystery|detective|crime|noir|polic[ií]ac|giallo|criminal/i, 'Novel·la negra'],
  [/science fiction|ciencia ficci|ciència-ficci|fantascienza|sci-fi|dystop/i, 'Ciència-ficció'],
  [/fantasy|fantas[iy]/i, 'Fantasia'],
  [/horror|terror/i, 'Terror'],
  [/romance|rom[aà]ntic/i, 'Romàntica'],
  [/historical fiction|fiction.{0,5}historical|novela hist|romanzo storico|novel·la hist/i, 'Novel·la històrica'],
  [/juvenile|young adult|children|infantil|ragazzi/i, 'Juvenil'],
  [/comic|graphic novel|manga|fumetti/i, 'Còmic'],
  [/poetry|poes[ií]a/i, 'Poesia'],
  [/drama|teatr|theat/i, 'Teatre'],
  [/biograph|autobiograph|memoir|biograf/i, 'Biografia'],
  [/self-help|autoayuda|autoajuda|personal growth|crescita personale/i, 'Autoajuda'],
  [/business|economics|management|econom[ií]a/i, 'Negocis'],
  [/philosoph|filosof/i, 'Filosofia'],
  [/psycholog|psicolog/i, 'Psicologia'],
  [/essay|ensayo|assaig|saggi|literary criticism|social science|political|sociolog/i, 'Assaig'],
  [/history|historia|storia|hist[oò]ria/i, 'Història'],
  [/science|nature|mathemat|ciencia|scienz|ci[eè]ncia/i, 'Divulgació'],
  [/travel|viaje|viagg|viatge/i, 'Viatges'],
  [/fiction|novel|narrativa|ficci[oó]n|romanzo|literary|literatura/i, 'Novel·la']
];

/* ===================== WEB APP + API ===================== */

/**
 * Sense paràmetres: servix la pàgina (mode Apps Script).
 * Amb ?fn=...: respon com a API JSON (mode GitHub Pages).
 */
function doGet(e) {
  if (e && e.parameter && e.parameter.fn) {
    return api_(e.parameter.fn, JSON.parse(e.parameter.args || '[]'), e.parameter.token);
  }
  // Si l'API està activada (implementació pública), la pàgina només es servix a la propietària
  if (getApiToken_()) {
    let active = '', owner = '';
    try { active = Session.getActiveUser().getEmail(); owner = Session.getEffectiveUser().getEmail(); } catch (err) {}
    if (!active || active !== owner) {
      return HtmlService.createHtmlOutput('<p style="font-family:sans-serif;padding:24px">Accés no autoritzat.</p>');
    }
  }
  const out = HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Les meues lectures')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
  if (FAVICON_URL) { try { out.setFaviconUrl(FAVICON_URL); } catch (e) {} }
  return out;
}

function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) {}
  return api_(body.fn, body.args || [], body.token);
}

const API_FUNCS = {
  getBooks: getBooks, saveBook: saveBook, deleteBook: deleteBook,
  searchBooks: searchBooks, getBookDetails: getBookDetails, getCovers: getCovers,
  getRecommendations: getRecommendations, identifyBook: identifyBook, translateText: translateText
};

function api_(fn, args, token) {
  const out = ContentService.createTextOutput().setMimeType(ContentService.MimeType.JSON);
  const secret = getApiToken_();
  if (!secret || token !== secret) return out.setContent(JSON.stringify({ error: 'unauthorized' }));
  if (!API_FUNCS[fn]) return out.setContent(JSON.stringify({ error: 'unknown function' }));
  try {
    return out.setContent(JSON.stringify({ ok: true, data: API_FUNCS[fn].apply(null, args || []) }));
  } catch (err) {
    return out.setContent(JSON.stringify({ error: String(err && err.message || err) }));
  }
}

function getApiToken_() { return PropertiesService.getScriptProperties().getProperty('API_TOKEN') || ''; }

/** Executa-ho una vegada per activar el mode GitHub Pages: crea la clau secreta i la mostra en el registre */
function createApiToken() {
  const t = Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('API_TOKEN', t);
  Logger.log('La teua clau secreta (copia-la): ' + t);
}

/** Executa-ho una vegada des de l'editor per preparar la pestanya i donar permisos */
function setup() {
  getSheet_();
}

function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) sh = ss.insertSheet(SHEET_NAME);
  // Escriu o completa la fila de capçaleres (afegeix les columnes noves si falten)
  const current = sh.getLastRow() === 0 ? [] : sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0];
  if (current.length < HEADERS.length || HEADERS.some((h, i) => current[i] !== h)) {
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function fmt_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return v === null || v === undefined ? '' : v;
}

function toCell_(h, v) {
  if (v === undefined || v === null) return '';
  if ((h === 'fechaInicio' || h === 'fechaFin') && v) {
    const p = String(v).split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }
  if ((h === 'paginas' || h === 'puntuacion') && v !== '') return Number(v);
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v; // evita que s'interprete com a fórmula
  return v;
}

function findRow_(sh, id) {
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0] === id) return i + 2;
  return 0;
}

/** Tots els llibres (llegits i pendents) */
function getBooks() {
  const sh = getSheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, HEADERS.length).getValues()
    .filter(r => r[0] !== '')
    .map(r => {
      const o = {};
      HEADERS.forEach((h, i) => o[h] = fmt_(r[i]));
      if (!o.estat) o.estat = 'llegit';
      return o;
    });
}

/** Crea (sense id) o actualitza (amb id) un llibre */
function saveBook(book) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = getSheet_();
    if (!book.id) {
      book.id = Utilities.getUuid();
      book.creado = new Date();
      sh.appendRow(HEADERS.map(h => toCell_(h, book[h])));
    } else {
      const row = findRow_(sh, book.id);
      if (!row) throw new Error('Llibre no trobat');
      const range = sh.getRange(row, 1, 1, HEADERS.length);
      book.creado = range.getValues()[0][HEADERS.indexOf('creado')];
      range.setValues([HEADERS.map(h => toCell_(h, book[h]))]);
    }
    return getBooks();
  } finally {
    lock.releaseLock();
  }
}

function deleteBook(id) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = getSheet_();
    const row = findRow_(sh, id);
    if (row) sh.deleteRow(row);
    return getBooks();
  } finally {
    lock.releaseLock();
  }
}

/* ===================== CERCA DE LLIBRES ===================== */

function fetchJson_(url) {
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('HTTP ' + res.getResponseCode());
  return JSON.parse(res.getContentText());
}
function gbKey_(sep) { return GOOGLE_BOOKS_API_KEY ? sep + 'key=' + GOOGLE_BOOKS_API_KEY : ''; }
function https_(u) { return (u || '').replace('http://', 'https://').replace('&edge=curl', ''); }

function mapGenre_(cats) {
  const txt = (cats || []).join(' | ');
  if (!txt) return '';
  for (const [re, g] of GENRE_RULES) if (re.test(txt)) return g;
  return '';
}

/** Cerca per títol, autor o ISBN: Google Books i, si falla, Open Library */
function searchBooks(q) {
  q = String(q || '').trim();
  if (!q) return [];
  return cached_('s_' + q.toLowerCase(), 6 * 3600, () => searchBooksRaw_(q));
}

/** Guarda en memòria cau els resultats (fa que repetir una cerca siga instantani) */
function cached_(k, secs, fn) {
  const cache = CacheService.getScriptCache();
  const key = 'c_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, k));
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const v = fn();
  const s = JSON.stringify(v);
  if (v && (!Array.isArray(v) || v.length) && s.length < 90000) { try { cache.put(key, s, secs); } catch (e) {} }
  return v;
}

function searchBooksRaw_(q) {
  const isbn = q.replace(/[-\s]/g, '');
  const isIsbn = /^\d{10}(\d{3})?$/.test(isbn);
  let out = [];
  try { out = searchGoogle_(isIsbn ? 'isbn:' + isbn : q); } catch (e) {}
  if (!out.length) { try { out = searchOpenLibrary_(isIsbn ? isbn : q, isIsbn); } catch (e) {} }
  return out;
}

function searchGoogle_(q) {
  const data = fetchJson_(GB + '?maxResults=20&printType=books&q=' + encodeURIComponent(q) + gbKey_('&'));
  return (data.items || []).map(it => {
    const v = it.volumeInfo || {};
    const ids = v.industryIdentifiers || [];
    return {
      source: 'google', id: it.id,
      titulo: (v.title || '') + (v.subtitle ? ': ' + v.subtitle : ''),
      autor: (v.authors || []).join(', '),
      genero: mapGenre_(v.categories),
      paginas: v.pageCount || '',
      portada: https_(v.imageLinks && (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail)),
      isbn: (ids.find(i => i.type === 'ISBN_13') || ids[0] || {}).identifier || '',
      idioma: langName_(v.language), lang: lang2_(v.language),
      info: [(v.publishedDate || '').slice(0, 4), v.publisher, (v.language || '').toUpperCase()].filter(Boolean).join(' · ')
    };
  });
}

function searchOpenLibrary_(q, isIsbn) {
  const fields = 'key,title,author_name,number_of_pages_median,cover_i,isbn,subject,first_publish_year,language';
  const data = fetchJson_(OL + '/search.json?limit=20&fields=' + fields + (isIsbn ? '&isbn=' : '&q=') + encodeURIComponent(q));
  return (data.docs || []).map(d => ({
    source: 'openlibrary', id: d.key,
    titulo: d.title || '',
    autor: (d.author_name || []).join(', '),
    genero: mapGenre_(d.subject),
    paginas: d.number_of_pages_median || '',
    portada: d.cover_i ? 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-M.jpg' : '',
    isbn: (d.isbn || [])[0] || '',
    idioma: (d.language || []).length === 1 ? langName_(d.language[0]) : '',
    lang: (d.language || []).length === 1 ? lang2_(d.language[0]) : '',
    info: d.first_publish_year ? String(d.first_publish_year) : ''
  }));
}

function olFind_(titulo, autor) {
  let url = OL + '/search.json?limit=1&fields=key,subject,cover_i&title=' + encodeURIComponent(titulo || '');
  if (autor) url += '&author=' + encodeURIComponent(String(autor).split(',')[0]);
  return (fetchJson_(url).docs || [])[0] || null;
}

function cleanText_(s) {
  s = String(s || '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '')
    .split(/\n-{5,}/)[0]                          // Open Library: talla la secció d'enllaços
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')      // [text](url) -> text
    .replace(/^\s*\[\d+\]:.*$/gm, '')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n').trim();
  if (s.length > 3000) s = s.slice(0, 3000).replace(/[^.!?]*$/, '') || s.slice(0, 3000);
  return s;
}

/** Busca a Google Books una descripció en un idioma concret (altres edicions del mateix llibre) */
function gbDescription_(titulo, autor, lang) {
  let q = 'intitle:"' + titulo + '"';
  if (autor) q += ' inauthor:"' + String(autor).split(',')[0].trim() + '"';
  const url = GB + '?maxResults=15&printType=books&q=' + encodeURIComponent(q) + (lang ? '&langRestrict=' + lang : '') + gbKey_('&');
  const items = fetchJson_(url).items || [];
  for (const it of items) {
    const v = it.volumeInfo || {};
    if (v.description && (!lang || lang2_(v.language) === lang)) return { desc: v.description, lang: lang2_(v.language), cats: v.categories || [] };
  }
  return null;
}

/**
 * Detalls de l'edició triada: gènere i resum en l'idioma d'aquesta edició.
 * b = { source, id, lang, titulo, autor, genero }
 */
function getBookDetails(b) {
  b = b || {};
  return cached_('d_' + [b.source, b.id, b.lang, b.titulo, b.autor].join('|'), 6 * 3600, () => getBookDetailsRaw_(b));
}

function getBookDetailsRaw_(b) {
  const lang = lang2_(b.lang);
  let desc = '', descLang = '', cats = [], workKey = '';

  // 1) La mateixa edició
  if (b.source === 'google' && b.id) {
    try {
      const v = fetchJson_(GB + '/' + encodeURIComponent(b.id) + gbKey_('?')).volumeInfo || {};
      desc = v.description || ''; descLang = lang2_(v.language) || lang;
      cats = v.categories || [];
    } catch (e) {}
  } else if (b.source === 'openlibrary' && b.id) {
    try {
      if (String(b.id).indexOf('/works/') === 0) workKey = b.id;
      else {
        const ed = fetchJson_(OL + b.id + '.json');
        if (ed.description) { desc = typeof ed.description === 'string' ? ed.description : (ed.description.value || ''); descLang = lang; }
        workKey = ((ed.works || [])[0] || {}).key || '';
      }
    } catch (e) {}
  }

  // 2) Una altra edició en el mateix idioma
  if (!desc && lang) {
    try { const r = gbDescription_(b.titulo, b.autor, lang); if (r) { desc = r.desc; descLang = r.lang; if (!cats.length) cats = r.cats; } } catch (e) {}
  }

  // 3) Open Library (gènere i, si cal, descripció en qualsevol idioma)
  if (!desc || !cats.length) {
    try {
      if (!workKey) { const d = olFind_(b.titulo, b.autor); if (d) { workKey = d.key; if (!cats.length) cats = d.subject || []; } }
      if (workKey) {
        const w = fetchJson_(OL + workKey + '.json');
        if (!desc && w.description) { desc = typeof w.description === 'string' ? w.description : (w.description.value || ''); descLang = ''; }
        if (!cats.length) cats = w.subjects || [];
      }
    } catch (e) {}
  }

  // 4) Qualsevol edició de Google Books
  if (!desc) {
    try { const r = gbDescription_(b.titulo, b.autor, ''); if (r) { desc = r.desc; descLang = r.lang; if (!cats.length) cats = r.cats; } } catch (e) {}
  }

  let resum = cleanText_(desc);
  // Si el resum no és en l'idioma de l'edició, el tradueix
  if (resum && lang && descLang !== lang && TRANSLATE_SUMMARY) {
    try { resum = cleanText_(LanguageApp.translate(resum, '', lang)); } catch (e) {}
  }
  return { genero: mapGenre_(cats) || b.genero || '', resum: resum };
}

/** Portades d'altres edicions, amb l'idioma de cada edició */
function getCovers(titulo, autor) {
  return cached_('cv_' + titulo + '|' + autor, 6 * 3600, () => getCoversRaw_(titulo, autor));
}

function getCoversRaw_(titulo, autor) {
  const out = [], seen = {};
  const add = (url, source, id, code) => {
    if (!url || seen[url]) return;
    seen[url] = 1;
    out.push({ url: url, source: source, id: id, lang: lang2_(code), idioma: langName_(code) });
  };
  try {
    let q = 'intitle:"' + titulo + '"';
    if (autor) q += ' inauthor:"' + String(autor).split(',')[0].trim() + '"';
    const d = fetchJson_(GB + '?maxResults=40&printType=books&q=' + encodeURIComponent(q) + gbKey_('&'));
    (d.items || []).forEach(it => {
      const v = it.volumeInfo || {}, il = v.imageLinks;
      if (il) add(https_(il.thumbnail || il.smallThumbnail), 'google', it.id, v.language);
    });
  } catch (e) {}
  try {
    const w = olFind_(titulo, autor);
    if (w) {
      const eds = fetchJson_(OL + w.key + '/editions.json?limit=60');
      (eds.entries || []).forEach(e => {
        const c = (e.covers || []).filter(x => x > 0)[0];
        const code = (((e.languages || [])[0] || {}).key || '').split('/').pop();
        if (c) add('https://covers.openlibrary.org/b/id/' + c + '-M.jpg', 'openlibrary', e.key, code);
      });
    }
  } catch (e) {}
  return out.slice(0, 36);
}

/* ===================== TRADUCCIÓ I FOTOS ===================== */

function translateText(text, lang) {
  if (!text || !lang) return text || '';
  try { return cleanText_(LanguageApp.translate(text, '', lang)); } catch (e) { return text; }
}

/**
 * Reconeix un llibre a partir d'una foto o captura (portada, missatge, captura d'una web...).
 * b64: imatge JPEG en base64 (sense el prefix data:). Retorna { titulo, autor, idioma }.
 */
function identifyBook(b64, mime) {
  const key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('NO_KEY');
  const prompt = 'Aquesta imatge mostra un llibre (la portada, una foto, o una captura de pantalla d\'un missatge, ' +
    'una web o una xarxa social on es recomana un llibre). Identifica el llibre principal. ' +
    'Respon NOMÉS amb JSON: {"titulo": "...", "autor": "...", "idioma": "codi ISO 639-1 de l\'edició si es veu, o buit"}. ' +
    'Si hi ha diversos llibres, tria el més destacat. Si no ho saps, deixa els camps buits.';
  const payload = {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime || 'image/jpeg', data: b64 } }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0 }
  };
  let lastErr = '';
  for (const model of GEMINI_MODELS) {
    const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + key, {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(payload), muteHttpExceptions: true
    });
    if (res.getResponseCode() === 404) { lastErr = 'Model ' + model + ' no disponible'; continue; }
    if (res.getResponseCode() !== 200) throw new Error('Gemini: ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 200));
    const data = JSON.parse(res.getContentText());
    const txt = (((data.candidates || [])[0] || {}).content || {}).parts || [];
    const raw = txt.map(p => p.text || '').join('').replace(/```json|```/g, '').trim();
    const o = JSON.parse(raw || '{}');
    return { titulo: o.titulo || '', autor: o.autor || '', idioma: langName_(o.idioma), lang: lang2_(o.idioma) };
  }
  throw new Error(lastErr || 'Gemini no disponible');
}

/* ===================== RECOMANACIONS ===================== */

// Gènere (valencià) -> tema de Google Books
const GENRE_SUBJECTS = {
  'Novel·la': 'fiction', 'Novel·la negra': 'mystery', 'Thriller': 'thriller', 'Fantasia': 'fantasy',
  'Ciència-ficció': 'science fiction', 'Terror': 'horror', 'Romàntica': 'romance', 'Novel·la històrica': 'historical fiction',
  'Juvenil': 'young adult fiction', 'Clàssic': 'classics', 'Assaig': 'essays', 'Biografia': 'biography',
  'Història': 'history', 'Divulgació': 'science', 'Filosofia': 'philosophy', 'Psicologia': 'psychology',
  'Poesia': 'poetry', 'Teatre': 'drama', 'Còmic': 'comics', 'Autoajuda': 'self-help', 'Negocis': 'business', 'Viatges': 'travel'
};

function normTitle_(s) {
  return String(s || '').split(':')[0].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, '').trim();
}
function langCodeFromName_(name) {
  for (const k in LANGS) if (k.length === 2 && LANGS[k] === name) return k;
  return '';
}

/**
 * Recomanacions a partir del perfil de lectura.
 * p = { authors: [...], genres: [...], lang: 'Italià', exclude: [títols], seed: 0 }
 */
function getRecommendations(p) {
  p = p || {};
  const seed = +p.seed || 0;
  const lang = langCodeFromName_(p.lang);
  const cache = CacheService.getScriptCache();
  const key = 'rec_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5,
    JSON.stringify([p.authors, p.genres, lang, seed, (p.exclude || []).length])));
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);

  const queries = [];
  (p.authors || []).slice(0, 3).forEach(a => queries.push({ q: 'inauthor:"' + a + '"', why: 'Perquè has llegit ' + a.split(' ').slice(-1)[0] }));
  (p.genres || []).slice(0, 3).forEach(g => { if (GENRE_SUBJECTS[g]) queries.push({ q: 'subject:"' + GENRE_SUBJECTS[g] + '"', why: 'Perquè t\'agrada: ' + g }); });
  if (!queries.length) {
    queries.push({ q: 'subject:"fiction"', why: 'Per a començar' }, { q: 'subject:"literary fiction"', why: 'Per a començar' });
  }

  const exclude = {};
  (p.exclude || []).forEach(t => exclude[normTitle_(t)] = 1);
  const start = (seed * 10) % 40;

  // Totes les consultes a Google Books en paral·lel (molt més ràpid)
  const reqs = queries.map(({ q }) => ({ url: GB + '?maxResults=20&printType=books&startIndex=' + start + '&q=' + encodeURIComponent(q) +
    (lang ? '&langRestrict=' + lang : '') + gbKey_('&'), muteHttpExceptions: true }));
  let responses = [];
  try { responses = UrlFetchApp.fetchAll(reqs); } catch (e) {}

  let lists = queries.map(({ why }, i) => {
    const out = [];
    const res = responses[i];
    if (!res || res.getResponseCode() !== 200) return out;
    (JSON.parse(res.getContentText()).items || []).forEach(it => {
      const v = it.volumeInfo || {};
      const il = v.imageLinks;
      const nt = normTitle_(v.title);
      if (!il || !v.title || !nt || exclude[nt] || out.length >= 4) return;
      exclude[nt] = 1;
      const ids = v.industryIdentifiers || [];
      out.push({
        source: 'google', id: it.id, why: why,
        titulo: (v.title || '') + (v.subtitle ? ': ' + v.subtitle : ''),
        autor: (v.authors || []).join(', '),
        genero: mapGenre_(v.categories),
        paginas: v.pageCount || '',
        portada: https_(il.thumbnail || il.smallThumbnail),
        isbn: (ids.find(x => x.type === 'ISBN_13') || ids[0] || {}).identifier || '',
        idioma: langName_(v.language), lang: lang2_(v.language),
        info: [(v.publishedDate || '').slice(0, 4), v.publisher, (v.language || '').toUpperCase()].filter(Boolean).join(' · ')
      });
    });
    return out;
  });

  // Si Google Books no respon (quota), prova amb Open Library
  if (!lists.some(l => l.length)) {
    const ol3 = Object.keys(LANG3TO2).find(k => LANG3TO2[k] === lang) || '';
    const olReqs = queries.map(({ q }) => {
      const m = q.match(/^(inauthor|subject):"(.+)"$/);
      const param = m && m[1] === 'inauthor' ? 'author=' : 'subject=';
      return { url: OL + '/search.json?limit=20&offset=' + start + '&fields=key,title,author_name,cover_i,number_of_pages_median,language,subject&' +
        param + encodeURIComponent(m ? m[2] : q) + (ol3 ? '&language=' + ol3 : ''), muteHttpExceptions: true };
    });
    let olRes = [];
    try { olRes = UrlFetchApp.fetchAll(olReqs); } catch (e) {}
    lists = queries.map(({ why }, i) => {
      const out = [], r = olRes[i];
      if (!r || r.getResponseCode() !== 200) return out;
      (JSON.parse(r.getContentText()).docs || []).forEach(d => {
        const nt = normTitle_(d.title);
        if (!d.cover_i || !nt || exclude[nt] || out.length >= 4) return;
        exclude[nt] = 1;
        out.push({ source: 'openlibrary', id: d.key, why: why, titulo: d.title, autor: (d.author_name || []).join(', '),
          genero: mapGenre_(d.subject), paginas: d.number_of_pages_median || '',
          portada: 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-M.jpg', isbn: '',
          idioma: ol3 ? langName_(ol3) : '', lang: lang, info: '' });
      });
      return out;
    });
  }

  // Intercala les llistes perquè hi haja varietat
  const res = [];
  for (let i = 0; i < 4; i++) lists.forEach(l => { if (l[i]) res.push(l[i]); });
  const final = res.slice(0, 12);
  if (final.length) { try { cache.put(key, JSON.stringify(final), 6 * 3600); } catch (e) {} }
  return final;
}
