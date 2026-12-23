/* ==========================================================================
 * calculs.js
 * ========================================================================== */
/**
 * GESTION LOGISTIQUE MMI — RÈGLES DE CALCUL (module partagé)
 * -----------------------------------------------------------------------------
 * Ce fichier est inclus À L'IDENTIQUE dans le serveur Apps Script et dans
 * l'interface web : une seule définition des quantités, statuts, coûts et
 * alertes. Il ne contient que des fonctions pures (aucun accès à Google Sheets).
 */
var Calculs = (function () {
  'use strict';

  /* ---------- Statuts de traitement (zingage / galva) ---------- */
  var STATUTS = {
    A_ENVOYER:     { code: 'A_ENVOYER',     libelle: 'À envoyer',           ton: 'neutre' },
    A_COMPLETER:   { code: 'A_COMPLETER',   libelle: 'Reste à envoyer',     ton: 'alerte' },
    EN_TRAITEMENT: { code: 'EN_TRAITEMENT', libelle: 'En traitement',       ton: 'info'   },
    RETOUR_PARTIEL:{ code: 'RETOUR_PARTIEL',libelle: 'Partiellement reçu',  ton: 'info'   },
    RETOUR_RETARD: { code: 'RETOUR_RETARD', libelle: 'Retour en retard',    ton: 'danger' },
    TRAITE:        { code: 'TRAITE',        libelle: 'Traité',              ton: 'succes' },
    HORS_SUIVI:    { code: 'HORS_SUIVI',    libelle: 'Sans envoi',          ton: 'neutre' }
  };

  /**
   * Échéances : un article non exporté apparaît `delai` jours avant sa date exigée
   * (délai réglable dans Administration, paramètre `cle`).
   */
  var CATEGORIES = {
    GALVA:   { libelle: 'Galva',   cle: 'DELAI_GALVA',   delai: 8 },
    ZINGAGE: { libelle: 'Zingage', cle: 'DELAI_ZINGAGE', delai: 6 },
    BRUT:    { libelle: 'Brut',    cle: 'DELAI_BRUT',    delai: 2 },
    AUTRE:   { libelle: 'Autres',  cle: 'DELAI_AUTRE',   delai: 4 }
  };

  var ANOMALIES = {
    QTE_ABSENTE:         { libelle: 'Quantité demandée (Qte) absente' },
    QTE_INVALIDE:        { libelle: 'Quantité demandée (Qte) illisible' },
    DATE_REELLE_INVALIDE:{ libelle: "Date réelle d'export invalide (0 ou texte)" },
    DATE_EXIGEE_ABSENTE: { libelle: "Date exigée d'expédition absente" },
    DATE_EXIGEE_INVALIDE:{ libelle: "Date exigée d'expédition invalide (0 ou texte)" },
    BCI_ABSENT:          { libelle: 'N° BCI absent' },
    BCI_FORMAT:          { libelle: 'Format de BCI inhabituel' },
    CLIENT_INCONNU:      { libelle: 'Client non identifié à partir du BCI' },
    OF_ABSENT:           { libelle: 'N° OF absent' },
    OF_INVALIDE:         { libelle: 'N° OF illisible' },
    DOUBLON:             { libelle: 'Lignes identiques (même BCI, OF et article)' }
  };

  var EPS = 1e-6;

  /* ---------- Conversions ---------- */
  function texte(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') return '';
    return String(v).replace(/[\u00a0\s]+/g, ' ').trim();
  }

  function sansAccent(v) {
    return texte(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  /** Nombre ou null. Accepte « 02 », « 1 234,5 ». Refuse les textes ambigus. */
  function nombre(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (v === null || v === undefined || typeof v === 'object') return null;
    var brut = String(v);
    if (/[\r\n]/.test(brut.trim())) return null;
    var s = brut.replace(/[\u00a0\u202f\s]/g, '').replace(',', '.');
    if (!/^[+-]?\d+(\.\d+)?$/.test(s)) return null;
    return parseFloat(s);
  }

  function arrondi(v, d) {
    if (v === null || v === undefined || !isFinite(v)) return null;
    var f = Math.pow(10, d === undefined ? 3 : d);
    return Math.round((v + (v >= 0 ? 1e-9 : -1e-9)) * f) / f;
  }

  function deuxChiffres(n) { return (n < 10 ? '0' : '') + n; }

  function dateValide(a, m, j) {
    if (a < 2000 || a > 2100) return false;
    var d = new Date(Date.UTC(a, m - 1, j));
    return d.getUTCFullYear() === a && d.getUTCMonth() === m - 1 && d.getUTCDate() === j;
  }

  /**
   * Date → 'AAAA-MM-JJ', ou '' si absente/invalide.
   * `formater` (facultatif) convertit un objet Date dans le fuseau du classeur.
   * La valeur 0 (= 30/12/1899 dans Sheets) n'est PAS une date d'export.
   */
  function jour(v, formater) {
    if (v === null || v === undefined || v === '') return '';
    var m;
    if (Object.prototype.toString.call(v) === '[object Date]') {
      if (isNaN(v.getTime())) return '';
      var s = formater ? formater(v)
        : v.getFullYear() + '-' + deuxChiffres(v.getMonth() + 1) + '-' + deuxChiffres(v.getDate());
      m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
      return m && dateValide(+m[1], +m[2], +m[3]) ? m[1] + '-' + m[2] + '-' + m[3] : '';
    }
    if (typeof v === 'number') {                       // numéro de série Sheets non formaté
      if (v < 36526 || v > 73050) return '';
      var d = new Date(Math.round((Math.floor(v) - 25569) * 86400000));
      return d.getUTCFullYear() + '-' + deuxChiffres(d.getUTCMonth() + 1) + '-' + deuxChiffres(d.getUTCDate());
    }
    var t = texte(v);
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t)) && dateValide(+m[1], +m[2], +m[3])) {
      return m[1] + '-' + deuxChiffres(+m[2]) + '-' + deuxChiffres(+m[3]);
    }
    if ((m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/.exec(t)) && dateValide(+m[3], +m[2], +m[1])) {
      return m[3] + '-' + deuxChiffres(+m[2]) + '-' + deuxChiffres(+m[1]);
    }
    return '';
  }

  function ecartJours(a, b) {                          // b - a, en jours
    return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  }

  function ajouterJours(d, n) {
    return new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  }

  /** Empreinte 53 bits (cyrb53), identique côté serveur et navigateur. */
  function empreinte(s) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57, i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  /* ---------- Identification des articles ---------- */
  function normaliserOF(v) {
    if (typeof v === 'number') { var s = String(v); while (s.length < 4) s = '0' + s; return s; }
    return texte(v);
  }

  function cleNaturelle(bci, of, article) {
    return [sansAccent(bci), sansAccent(of), sansAccent(article)].join('|');
  }

  /**
   * Code client = 2ᵉ segment du BCI (25-02-065 → 02). Vérifié sur les données :
   * c'est la règle déjà appliquée par votre classeur. Sinon, BCI complet.
   */
  function codeClient(bci) {
    var m = /(?:^|\s)\d{2}-([a-z0-9]{1,6})-\d{2,4}(?:\s|$)/i.exec(texte(bci));
    return (m ? m[1] : texte(bci)).toUpperCase();
  }

  function normaliserCodeClient(c) {
    var t = texte(c).toUpperCase();
    return /^\d$/.test(t) ? '0' + t : t;
  }

  /** Traitement suggéré d'après « Couleur / traitement » (simple aide à la saisie). */
  function traitementSuggere(couleur) {
    var t = sansAccent(couleur);
    if (/\b(tole|tube)s? galva/.test(t)) return '';          // matière déjà galvanisée à l'achat
    if (/galva/.test(t)) return 'Galva';
    if (/zing|\bzn\b/.test(t)) return 'Zingage';
    return '';
  }

  /**
   * Catégorie d'échéance, lue uniquement dans « Couleur / traitement ».
   * Un article brut en partie seulement (« RAL 9005 mat + brut ») suit le délai le plus long.
   */
  function categorie(couleur) {
    var t = traitementSuggere(couleur), s = sansAccent(couleur);
    if (t) return t === 'Galva' ? 'GALVA' : 'ZINGAGE';
    return /\bbrut(e|s|es)?\b/.test(s) && !/\bral|pein|pien|primaire|appret|sabl|interpon|epoxy|laqu|poudre|\b[1-9]0\d\d\b/.test(s) ? 'BRUT' : 'AUTRE';
  }

  function delais(params) {
    var r = {}, k, v;
    for (k in CATEGORIES) { v = nombre((params || {})[CATEGORIES[k].cle]); r[k] = v === null ? CATEGORIES[k].delai : v; }
    return r;
  }

  /**
   * Transforme une ligne brute de DONNE. `col` = index de chaque colonne,
   * déterminé à partir des en-têtes réels. Renvoie null si la ligne est vide.
   */
  function normaliserLigne(l, col, numero, formater) {
    var article = texte(l[col.article]), bci = texte(l[col.bci]);
    var of = normaliserOF(l[col.of]);
    if (!article && !bci) return null;
    if (/^\d{2}-[a-z]+-\d+$/i.test(bci)) bci = bci.toUpperCase();
    var anomalies = [], brutQ = l[col.qte], qte = nombre(brutQ);
    if (qte === null || qte <= 0) {
      anomalies.push(texte(brutQ) === '' ? 'QTE_ABSENTE' : 'QTE_INVALIDE');
      qte = null;
    }
    var ex = jour(l[col.dateExigee], formater), re = jour(l[col.dateReelle], formater);
    if (!ex) anomalies.push(l[col.dateExigee] === '' || l[col.dateExigee] === null || l[col.dateExigee] === undefined
      ? 'DATE_EXIGEE_ABSENTE' : 'DATE_EXIGEE_INVALIDE');
    var hVide = l[col.dateReelle] === '' || l[col.dateReelle] === null || l[col.dateReelle] === undefined;
    if (!re && !hVide) anomalies.push('DATE_REELLE_INVALIDE');
    if (!bci) anomalies.push('BCI_ABSENT');
    else if (!/^\d{2}-[A-Z0-9]{2,6}-\d{3,4}$/.test(bci)) anomalies.push('BCI_FORMAT');
    if (!of) anomalies.push('OF_ABSENT');
    else if (!/[a-z0-9]/i.test(of)) { anomalies.push('OF_INVALIDE'); of = ''; }
    return {
      ligne: numero, bci: bci, of: of, article: article, qte: qte,
      couleur: texte(l[col.couleur]), dateExigee: ex, dateReelle: re,
      poidsAvant: nombre(l[col.poidsAvant]), poidsApres: nombre(l[col.poidsApres]),
      anomalies: anomalies, cle: ''
    };
  }

  /** Attribue une clé stable à chaque article (numéro d'occurrence si doublon). */
  function attribuerCles(articles) {
    var vus = {}, i, a, k;
    for (i = 0; i < articles.length; i++) {
      a = articles[i];
      k = cleNaturelle(a.bci, a.of, a.article);
      vus[k] = (vus[k] || 0) + 1;
      a.cle = empreinte(k) + (vus[k] > 1 ? '-' + vus[k] : '');
      a._k = k;
    }
    for (i = 0; i < articles.length; i++) {
      if (vus[articles[i]._k] > 1) articles[i].anomalies.push('DOUBLON');
      delete articles[i]._k;
    }
    return articles;
  }

  /* ---------- Coûts ---------- */
  /** Tarif en vigueur à la date donnée ; null si aucun tarif n'a été configuré. */
  function tarifApplicable(tarifs, traitement, sens, sousTraitant, date) {
    var st = sansAccent(sousTraitant), meilleur = null;
    (tarifs || []).forEach(function (t) {
      if (t.statut === 'ANNULE' || t.traitement !== traitement || t.sens !== sens || t.dateEffet > date) return;
      var specifique = sansAccent(t.sousTraitant);
      if (specifique && specifique !== st) return;
      var rang = (specifique ? '1' : '0') + t.dateEffet + (t.creeLe || '');
      if (!meilleur || rang > meilleur.rang) meilleur = { rang: rang, tarif: t };
    });
    return meilleur ? nombre(meilleur.tarif.tarifKg) : null;
  }

  /** Coût = poids réellement pesé × tarif au kg (jamais un poids théorique). */
  function cout(poidsReel, tarifKg) {
    if (poidsReel === null || poidsReel === undefined || tarifKg === null || tarifKg === undefined || tarifKg === '') return null;
    return arrondi(poidsReel * tarifKg, 3);
  }

  function somme(liste, champ) {
    var t = 0, i, v;
    for (i = 0; i < liste.length; i++) { v = nombre(liste[i][champ]); if (v !== null) t += v; }
    return arrondi(t, 6);
  }

  function resumeTraitement(envois, receptions) {
    var coutE = somme(envois, 'cout'), coutR = somme(receptions, 'cout');
    var pE = somme(envois, 'poids'), pR = somme(receptions, 'poids');
    var sansTarif = function (o) { return nombre(o.tarifKg) === null; };
    var manqueE = envois.filter(sansTarif).length, manqueR = receptions.filter(sansTarif).length;
    var total = arrondi(coutE + coutR, 3);
    return {
      nbEnvois: envois.length, nbReceptions: receptions.length,
      qteEnvoyee: somme(envois, 'qte'), qteRecue: somme(receptions, 'qte'),
      poidsEnvoye: pE, poidsRecu: pR, ecartPoids: arrondi(pR - pE, 3),
      coutEnvois: arrondi(coutE, 3), coutReceptions: arrondi(coutR, 3), coutTotal: total,
      envoisSansTarif: manqueE, receptionsSansTarif: manqueR,
      coutMoyenKg: pE > 0 && !manqueE && total > 0 ? arrondi(total / pE, 4) : null
    };
  }

  /* ---------- Statut d'un article ---------- */
  function parDate(champ) {
    return function (a, b) {
      return a[champ] < b[champ] ? -1 : a[champ] > b[champ] ? 1 : (a.creeLe || '') < (b.creeLe || '') ? -1 : 1;
    };
  }

  /**
   * Situation d'un article vis-à-vis du zingage et de la galva.
   *  - « À envoyer » : DONNE demande un zingage ou une galva, rien n'est parti et la
   *    colonne « Date réelle d'export » est vide (un article déjà livré n'est plus à traiter).
   *  - « Traité » : tout ce qui est parti est revenu, et la Qte entière est partie.
   * Priorité : Retour en retard > Partiellement reçu > En traitement > Reste à envoyer > Traité.
   */
  function evaluerTraitement(a) {
    var t = a.trt, ouverts = a.envois.filter(function (e) { return !e.suivi.complet; });
    var prevu = traitementSuggere(a.couleur), attendu = !a.dateReelle && (!!prevu || a.envois.length > 0);
    var tard = ouverts.filter(function (e) { return e.suivi.etat === 'EN_RETARD'; });
    var r = {
      traitementPrevu: prevu, concerne: !!prevu || a.envois.length > 0, qteEnvoyee: t.qteEnvoyee, qteRecue: t.qteRecue,
      qteChez: arrondi(ouverts.reduce(function (n, e) { return n + e.suivi.qteRestante; }, 0), 6),
      qteAEnvoyer: attendu && a.qte !== null ? arrondi(Math.max(0, a.qte - t.qteEnvoyee), 6) : 0,
      retourPrevu: ouverts.reduce(function (m, e) { return e.datePrevue && (!m || e.datePrevue < m) ? e.datePrevue : m; }, ''),
      joursRetard: tard.reduce(function (m, e) { return Math.max(m, e.suivi.joursRetard); }, 0)
    };
    r.statut = tard.length ? 'RETOUR_RETARD' : ouverts.length ? (r.qteRecue > 0 ? 'RETOUR_PARTIEL' : 'EN_TRAITEMENT')
      : a.envois.length ? (r.qteAEnvoyer > EPS ? 'A_COMPLETER' : 'TRAITE') : attendu ? 'A_ENVOYER' : 'HORS_SUIVI';
    r.suivi = r.statut !== 'HORS_SUIVI';
    return r;
  }

  /* ---------- Opérations avec retours partiels (commandes, sous-traitance, traitement) ---------- */
  function evaluerOperation(op, retours, champQte, champDate, aujourdhui) {
    var attendu = nombre(op[champQte]) || 0, recu = 0, dateFin = '', tri = retours.slice().sort(parDate('dateReception')), i;
    for (i = 0; i < tri.length; i++) {
      recu += nombre(tri[i].qte) || 0;
      if (!dateFin && recu >= attendu - EPS) dateFin = tri[i].dateReception;
    }
    var complet = !!dateFin, prevue = op[champDate] || '';
    var retard = !!prevue && (complet ? dateFin > prevue : prevue < aujourdhui);
    return {
      qteRecue: arrondi(recu, 6), qteRestante: arrondi(Math.max(0, attendu - recu), 6),
      excedent: arrondi(Math.max(0, recu - attendu), 6), complet: complet, dateFin: dateFin,
      derniereReception: tri.length ? tri[tri.length - 1].dateReception : '',
      joursRetard: retard ? ecartJours(prevue, complet ? dateFin : aujourdhui) : 0,
      etat: complet ? (retard ? 'RECU_EN_RETARD' : 'RECU') : retard ? 'EN_RETARD' : recu > 0 ? 'PARTIEL' : 'EN_ATTENTE'
    };
  }

  var ETATS = {
    EN_ATTENTE:     { libelle: 'En attente',        ton: 'neutre' },
    PARTIEL:        { libelle: 'Partiellement reçu', ton: 'info' },
    EN_RETARD:      { libelle: 'En retard',         ton: 'danger' },
    RECU:           { libelle: 'Reçu',              ton: 'succes' },
    RECU_EN_RETARD: { libelle: 'Reçu en retard',    ton: 'alerte' }
  };

  function actifs(liste) { return (liste || []).filter(function (r) { return r.statut !== 'ANNULE'; }); }

  function grouper(liste, champ) {
    var g = {};
    liste.forEach(function (r) { (g[r[champ]] = g[r[champ]] || []).push(r); });
    return g;
  }

  /**
   * Rattache un mouvement à son article. Si la clé n'existe plus (ex. : un N° OF
   * a été ajouté après coup dans DONNE), on accepte BCI + article lorsqu'il n'y a
   * qu'un seul candidat ; sinon le mouvement est signalé « orphelin ».
   */
  function rattacher(mouvements, parCle, resoudre, orphelins, table) {
    return mouvements.map(function (m) {
      if (!m.cle || parCle[m.cle]) return m;
      var k = resoudre(m);
      if (parCle[k]) return Object.assign({}, m, { cle: k, of: parCle[k].of, cleOrigine: m.cle });
      orphelins.push({ table: table, mouvement: m });
      return m;
    });
  }

  /** Construit la vue complète : articles, affaires, OF, opérations, alertes. */
  function construire(d, aujourdhui) {
    var mv = d.mouvements || {}, delai = delais(d.parametres), clients = {}, orphelins = [];
    (d.clients || []).forEach(function (c) { if (c.statut !== 'ANNULE') clients[normaliserCodeClient(c.code)] = c.nom; });
    var parCle = {}, parBciArticle = {}, articles = d.articles.map(function (a) { return Object.assign({}, a, { anomalies: a.anomalies.slice() }); });
    articles.forEach(function (a) {
      parCle[a.cle] = a;
      var k = cleNaturelle(a.bci, '', a.article);
      (parBciArticle[k] = parBciArticle[k] || []).push(a);
    });
    /** Clé actuelle de l'article d'un mouvement (tolère un N° OF ajouté après coup). */
    var resoudre = function (m) {
      if (parCle[m.cle]) return m.cle;
      var c = parBciArticle[cleNaturelle(m.bci, '', m.article)] || [];
      return c.length === 1 ? c[0].cle : m.cle;
    };
    var r = function (t) { return rattacher(actifs(mv[t]), parCle, resoudre, orphelins, t); };
    var st = r('SOUS_TRAITANCE'), envois = r('TRT_ENVOIS'), trtRec = r('TRT_RECEPTIONS');
    var commandes = actifs(mv.COMMANDES), receptions = actifs(mv.RECEPTIONS), stRet = actifs(mv.ST_RETOURS);

    var gRec = grouper(trtRec, 'cle');
    var gCmd = grouper(receptions, 'commandeId'), gSt = grouper(stRet, 'operationId'), gTrt = grouper(trtRec, 'envoiId');

    commandes = commandes.map(function (c) {
      return Object.assign({}, c, { retours: gCmd[c.id] || [] }, { suivi: evaluerOperation(c, gCmd[c.id] || [], 'qteCommandee', 'datePrevue', aujourdhui) });
    });
    var enrichir = function (g) {
      return function (o) {
        var a = parCle[o.cle], s = evaluerOperation(o, g[o.id] || [], 'qte', 'datePrevue', aujourdhui);
        var fin = s.complet ? '' : (o.datePrevue && o.datePrevue > aujourdhui ? o.datePrevue : '');
        s.risque = !!(a && !s.complet && a.dateExigee && !a.dateReelle &&
          (s.etat === 'EN_RETARD' || (fin && fin > a.dateExigee) || a.dateExigee < aujourdhui));
        return Object.assign({}, o, { retours: g[o.id] || [], suivi: s, dateExigee: a ? a.dateExigee : '' });
      };
    };
    st = st.map(enrichir(gSt));
    envois = envois.map(enrichir(gTrt));
    var gSto = grouper(st, 'cle'), gEnvE = grouper(envois, 'cle');

    var affaires = {}, ofs = {};
    articles.forEach(function (a) {
      a.sousTraitance = gSto[a.cle] || [];
      a.envois = (gEnvE[a.cle] || []).slice().sort(parDate('dateEnvoi'));
      a.receptionsTrt = (gRec[a.cle] || []).slice().sort(parDate('dateReception'));
      a.trt = resumeTraitement(a.envois, a.receptionsTrt);
      Object.assign(a, evaluerTraitement(a));
      a.categorie = categorie(a.couleur);
      a.joursRestants = a.dateExigee && !a.dateReelle ? ecartJours(aujourdhui, a.dateExigee) : null;
      a.echeance = a.joursRestants === null || a.joursRestants > delai[a.categorie] ? '' : a.joursRestants < 0 ? 'DEPASSEE' : 'A_VENIR';
      a.poidsTheoAvant = a.qte !== null && a.poidsAvant !== null ? arrondi(a.qte * a.poidsAvant, 3) : null;
      a.poidsTheoApres = a.qte !== null && a.poidsApres !== null ? arrondi(a.qte * a.poidsApres, 3) : null;
      a.codeClient = normaliserCodeClient(codeClient(a.bci));
      a.client = clients[a.codeClient] || '';
      if (!a.client && a.bci) a.anomalies.push('CLIENT_INCONNU');
      a.recherche = sansAccent([a.bci, a.of, a.article, a.client, a.couleur].join(' '));
      var kb = sansAccent(a.bci) || '(sans bci)';
      var f = affaires[kb] = affaires[kb] || { cle: kb, bci: a.bci || '(sans BCI)', client: a.client, codeClient: a.codeClient, articles: [] };
      f.articles.push(a);
      if (a.of) { (ofs[a.of] = ofs[a.of] || []).push(a); }
    });
    var listeAffaires = Object.keys(affaires).map(function (k) { return resumerAffaire(affaires[k]); });
    var modele = {
      aujourdhui: aujourdhui, articles: articles, parCle: parCle, affaires: listeAffaires, parBci: affaires, ofs: ofs,
      commandes: commandes, sousTraitance: st, envois: envois, receptionsTrt: trtRec, receptions: receptions, stRetours: stRet,
      orphelins: orphelins, clients: clients, resoudre: resoudre, delais: delai
    };
    modele.alertes = alertes(modele);
    return modele;
  }

  function resumerAffaire(f) {
    var r = indicateurs(f.articles);
    for (var k in r) f[k] = r[k];
    f.nbOF = Object.keys(f.articles.reduce(function (o, a) { if (a.of) o[a.of] = 1; return o; }, {})).length;
    var min = function (champ, garder) { return f.articles.reduce(function (m, a) { return garder(a) && a[champ] && (!m || a[champ] < m) ? a[champ] : m; }, ''); };
    f.prochaineDate = min('dateExigee', function (a) { return a.suivi && a.statut !== 'TRAITE'; });
    f.retourPrevu = min('retourPrevu', function () { return true; });
    f.statut = r.nbRetard ? 'RETOUR_RETARD' : r.nbChez ? 'EN_TRAITEMENT' : r.nbAEnvoyer ? 'A_ENVOYER' : r.nbTraites ? 'TRAITE' : 'HORS_SUIVI';
    f.joursRetard = f.articles.reduce(function (m, a) { return Math.max(m, a.joursRetard); }, 0);
    return f;
  }

  var STATUTS_AFFAIRE = {
    RETOUR_RETARD: { libelle: 'Retour en retard', ton: 'danger' },
    EN_TRAITEMENT: { libelle: 'En traitement',    ton: 'info' },
    A_ENVOYER:     { libelle: 'À envoyer',        ton: 'alerte' },
    TRAITE:        { libelle: 'Traitée',          ton: 'succes' },
    HORS_SUIVI:    { libelle: 'Sans envoi',       ton: 'neutre' }
  };

  /**
   * Indicateurs calculés sur n'importe quel sous-ensemble d'articles.
   * `qte` ne compte que les articles suivis (à envoyer, envoyés ou traités).
   */
  function indicateurs(articles) {
    var r = { nbArticles: articles.length, nbSuivis: 0, qte: 0, qteEnvoyee: 0, qteRecue: 0, qteChez: 0, qteAEnvoyer: 0,
      nbAEnvoyer: 0, nbChez: 0, nbRetard: 0, nbTraites: 0, nbSansQte: 0 }, utile = 0;
    articles.forEach(function (a) {
      if (a.qte === null) r.nbSansQte++;
      if (!a.suivi) return;
      r.nbSuivis++; r.qte += a.qte || 0;
      r.qteEnvoyee += a.qteEnvoyee; r.qteRecue += a.qteRecue; r.qteChez += a.qteChez; r.qteAEnvoyer += a.qteAEnvoyer;
      utile += a.qte === null ? 0 : Math.min(a.qte, a.qteRecue);          // une reprise ne compte pas deux fois
      if (a.statut === 'A_ENVOYER' || a.qteAEnvoyer > EPS) r.nbAEnvoyer++;
      if (a.qteChez > EPS) r.nbChez++;
      if (a.statut === 'RETOUR_RETARD') r.nbRetard++;
      if (a.statut === 'TRAITE') r.nbTraites++;
    });
    r.taux = r.qte > 0 ? utile / r.qte : null;
    r.tauxRetour = r.qteEnvoyee > 0 ? r.qteRecue / r.qteEnvoyee : null;
    return r;
  }

  /* ---------- Alertes ---------- */
  function alertes(M) {
    var L = [];
    var j = function (n) { return n + (n > 1 ? ' jours' : ' jour'); };
    M.articles.forEach(function (a) {
      if (!(a.qteAEnvoyer > EPS) || !a.echeance) return;
      var n = a.joursRestants;
      L.push({ type: 'ENVOI_A_PREVOIR', gravite: 2, jours: -n, cle: a.cle, bci: a.bci, of: a.of, article: a.article, date: a.dateExigee,
        message: a.qteAEnvoyer + (a.qteAEnvoyer > 1 ? ' pièces' : ' pièce') + ' à envoyer' + (a.traitementPrevu ? ' (' + a.traitementPrevu + ')' : '') + ' : date exigée ' + (n < 0 ? 'dépassée de ' + j(-n) : n === 0 ? "aujourd'hui" : 'dans ' + j(n)) });
    });
    M.commandes.forEach(function (c) {
      if (c.suivi.complet) return;
      var retard = c.suivi.etat === 'EN_RETARD';
      L.push({ type: 'NON_RECU', gravite: retard ? 3 : 1, jours: c.suivi.joursRetard, cle: c.cle, bci: c.bci, of: c.of, article: c.designation, date: c.datePrevue,
        message: (retard ? 'Livraison en retard de ' + j(c.suivi.joursRetard) : 'En attente') + ' — reste ' + c.suivi.qteRestante + ' ' + (c.unite || '') + ' (' + c.fournisseur + ')' });
    });
    [[M.envois, 'RETOUR_TRAITEMENT'], [M.sousTraitance, 'SOUS_TRAITANCE']].forEach(function (x) {
      x[0].forEach(function (o) {
        var retard = o.suivi.etat === 'EN_RETARD';
        if (o.suivi.complet || !(o.suivi.risque || retard)) return;
        L.push({ type: x[1], gravite: retard ? 3 : 2, jours: o.suivi.joursRetard, cle: o.cle, bci: o.bci, of: o.of, article: o.article, date: o.datePrevue,
          message: (o.traitement || o.operation) + (o.sousTraitant ? ' chez ' + o.sousTraitant : '') +
            (retard ? ' : retour en retard de ' + j(o.suivi.joursRetard) : ' : retour non compatible avec la date exigée') + ', reste ' + o.suivi.qteRestante });
      });
    });
    [[M.envois, 'Envoi', 'dateEnvoi'], [M.receptionsTrt, 'Réception', 'dateReception']].forEach(function (x) {
      x[0].forEach(function (o) {
        if (nombre(o.tarifKg) !== null || o.coutMasque) return;
        L.push({ type: 'TARIF_MANQUANT', gravite: 1, jours: 0, cle: o.cle, bci: o.bci, of: o.of, article: o.article, date: o[x[2]],
          message: x[1] + ' ' + o.traitement + ' du ' + o[x[2]].split('-').reverse().join('/') + ' sans tarif au kg : coût non calculé' });
      });
    });
    M.orphelins.forEach(function (x) {
      var o = x.mouvement;
      L.push({ type: 'ORPHELIN', gravite: 2, jours: 0, cle: o.cle, bci: o.bci, of: o.of, article: o.article, date: o.dateEnvoi || o.dateReception || '',
        message: (x.table === 'TRT_RECEPTIONS' ? 'Réception' : 'Envoi') + (x.table === 'SOUS_TRAITANCE' ? ' en sous-traitance' : ' ' + o.traitement) + ' : cet article ne figure plus dans DONNE (ligne supprimée ou renommée)' });
    });
    return L.sort(function (a, b) { return b.gravite - a.gravite || b.jours - a.jours; });
  }

  var TYPES_ALERTE = {
    RETOUR_TRAITEMENT: { libelle: 'Retours de traitement',    module: 'traitement' },
    ENVOI_A_PREVOIR:   { libelle: 'Envois à prévoir',         module: 'traitement' },
    NON_RECU:       { libelle: 'Articles non reçus',          module: 'receptions' },
    SOUS_TRAITANCE: { libelle: 'Sous-traitance à risque',     module: 'soustraitance' },
    TARIF_MANQUANT: { libelle: 'Tarifs manquants',            module: 'traitement' },
    ORPHELIN:       { libelle: 'Articles absents de DONNE',   module: 'tableau', siPresent: true }
  };

  /* ---------- Contrôles métier avant enregistrement ---------- */
  /** Renvoie un message d'erreur, ou '' si l'opération est cohérente. */
  function controler(table, rec, M, mv) {
    var autres = function (t, champ, val) {
      return actifs(mv[t]).filter(function (r) { return r[champ] === val && r.id !== rec.id; });
    };
    var a = rec.cle ? M.parCle[rec.cle] : null, q = nombre(rec.qte), dejaFait, parent;
    if (rec.cle && !a && (table === 'SOUS_TRAITANCE' || table === 'TRT_ENVOIS')) return "Article introuvable dans DONNE. Actualisez les données puis réessayez.";
    if (table === 'TRT_ENVOIS' || table === 'SOUS_TRAITANCE') {
      var retT = table === 'TRT_ENVOIS' ? 'TRT_RECEPTIONS' : 'ST_RETOURS', lien = table === 'TRT_ENVOIS' ? 'envoiId' : 'operationId';
      var retours = autres(retT, lien, rec.id), recu = somme(retours, 'qte');
      if (q < recu - EPS) return 'La quantité envoyée ne peut pas être inférieure à la quantité déjà reçue (' + recu + ').';
      if (retours.some(function (x) { return x.dateReception < rec.dateEnvoi; })) return "La date d'envoi est postérieure à une réception déjà enregistrée.";
      if (rec.datePrevue && rec.datePrevue < rec.dateEnvoi) return "La date prévue de retour est antérieure à la date d'envoi.";
      if (a.qte !== null) {
        var enCours = (table === 'TRT_ENVOIS' ? M.envois : M.sousTraitance).filter(function (o) {
          return o.cle === rec.cle && o.id !== rec.id && (table === 'TRT_ENVOIS' || sansAccent(o.operation) === sansAccent(rec.operation));
        }).reduce(function (s, o) { return s + o.suivi.qteRestante; }, 0);
        if (enCours + q - recu > a.qte + EPS) return 'Quantité trop élevée : ' + a.qte + ' demandés' + (enCours ? ', dont ' + enCours + ' déjà chez le sous-traitant pour cette opération' : '') + '.';
      }
    }
    if (table === 'TRT_RECEPTIONS' || table === 'ST_RETOURS') {
      var tp = table === 'TRT_RECEPTIONS' ? 'TRT_ENVOIS' : 'SOUS_TRAITANCE', ch = table === 'TRT_RECEPTIONS' ? 'envoiId' : 'operationId';
      parent = actifs(mv[tp]).filter(function (p) { return p.id === rec[ch]; })[0];
      if (!parent) return "L'envoi correspondant est introuvable ou annulé.";
      if (rec.dateReception < parent.dateEnvoi) return "La date de réception est antérieure à la date d'envoi (" + parent.dateEnvoi.split('-').reverse().join('/') + ').';
      dejaFait = somme(autres(table, ch, rec[ch]), 'qte');
      if (dejaFait + q > nombre(parent.qte) + EPS) return 'Quantité trop élevée : ' + parent.qte + ' envoyés, ' + dejaFait + ' déjà reçus, il reste ' + arrondi(parent.qte - dejaFait, 6) + ' à recevoir.';
    }
    if (table === 'RECEPTIONS') {
      parent = actifs(mv.COMMANDES).filter(function (p) { return p.id === rec.commandeId; })[0];
      if (!parent) return 'La commande correspondante est introuvable ou annulée.';
    }
    if (table === 'COMMANDES' && rec.dateCommande && rec.datePrevue < rec.dateCommande) return 'La date prévue de réception est antérieure à la date de commande.';
    return '';
  }

  /** Une opération ayant des retours actifs ne peut pas être annulée. */
  function controlerAnnulation(table, rec, mv) {
    var liens = { TRT_ENVOIS: ['TRT_RECEPTIONS', 'envoiId'], SOUS_TRAITANCE: ['ST_RETOURS', 'operationId'], COMMANDES: ['RECEPTIONS', 'commandeId'] }[table];
    if (!liens) return '';
    var n = actifs(mv[liens[0]]).filter(function (r) { return r[liens[1]] === rec.id; }).length;
    return n ? 'Annulez d\'abord ' + (n > 1 ? 'les ' + n + ' réceptions liées' : 'la réception liée') + ' à cette opération.' : '';
  }

  return {
    STATUTS: STATUTS, STATUTS_AFFAIRE: STATUTS_AFFAIRE, ETATS: ETATS, ANOMALIES: ANOMALIES, CATEGORIES: CATEGORIES, TYPES_ALERTE: TYPES_ALERTE,
    texte: texte, sansAccent: sansAccent, nombre: nombre, arrondi: arrondi, jour: jour, ecartJours: ecartJours, ajouterJours: ajouterJours,
    empreinte: empreinte, cleNaturelle: cleNaturelle, codeClient: codeClient, normaliserCodeClient: normaliserCodeClient,
    traitementSuggere: traitementSuggere, categorie: categorie, delais: delais, normaliserLigne: normaliserLigne, attribuerCles: attribuerCles,
    tarifApplicable: tarifApplicable, cout: cout, somme: somme, resumeTraitement: resumeTraitement,
    evaluerTraitement: evaluerTraitement, evaluerOperation: evaluerOperation, construire: construire, indicateurs: indicateurs,
    controler: controler, controlerAnnulation: controlerAnnulation, actifs: actifs, grouper: grouper
  };
})();


/* ==========================================================================
 * schema.js
 * ========================================================================== */
/**
 * GESTION LOGISTIQUE MMI — SCHÉMA DES DONNÉES (module partagé)
 * -----------------------------------------------------------------------------
 * Décrit les feuilles créées par l'application (préfixe « MMI_ »), leurs champs
 * et leurs contrôles de saisie. La feuille DONNE n'y figure pas : elle n'est
 * jamais restructurée.
 */
var Schema = (function () {
  'use strict';

  var MODULES = {
    tableau:        'Tableau de bord',
    affaires:       'Affaires et articles',
    receptions:     'Réceptions',
    soustraitance:  'Sous-traitance',
    traitement:     'Zingage / Galva',
    couts:          'Coûts et tarifs',
    rapports:       'Rapports',
    controle:       'Échéances',
    historique:     'Historique',
    administration: 'Administration'
  };

  var ROLES = {
    ADMIN:        'Administrateur',
    LOGISTIQUE:   'Responsable logistique',
    PRODUCTION:   'Responsable production',
    CONSULTATION: 'Consultation'
  };

  /** Droits par défaut : V = voir, A = ajouter, M = modifier, S = supprimer (annuler). */
  var DROITS_DEFAUT = {
    ADMIN:        { tableau: 'V', affaires: 'V', receptions: 'VAMS', soustraitance: 'VAMS', traitement: 'VAMS', couts: 'VAMS', rapports: 'V', controle: 'V', historique: 'V', administration: 'VAMS' },
    LOGISTIQUE:   { tableau: 'V', affaires: 'V', receptions: 'VAMS', soustraitance: 'VAMS', traitement: 'VAMS', couts: 'V', rapports: 'V', controle: 'V', historique: 'V', administration: '' },
    PRODUCTION:   { tableau: 'V', affaires: 'V', receptions: 'VAM', soustraitance: 'VAM', traitement: 'V', couts: '', rapports: 'V', controle: 'V', historique: '', administration: '' },
    CONSULTATION: { tableau: 'V', affaires: 'V', receptions: 'V', soustraitance: 'V', traitement: 'V', couts: '', rapports: 'V', controle: '', historique: '', administration: '' }
  };

  var TRAITEMENTS = ['Zingage', 'Galva'];

  var ARTICLE = [
    { n: 'cle',     l: 'Article',          t: 'article', req: true },
    { n: 'bci',     l: 'BCI-Destination',  t: 'copie' },
    { n: 'of',      l: 'N° OF',            t: 'copie' },
    { n: 'article', l: 'Article',          t: 'copie' }
  ];
  var TRANSPORT = [
    { n: 'transporteur', l: 'Transporteur',              t: 'texte', req: true, suggestions: 'transporteur' },
    { n: 'chauffeur',    l: 'Chauffeur',                 t: 'texte', req: true, suggestions: 'chauffeur' },
    { n: 'camion',       l: 'Immatriculation du camion', t: 'texte', req: true, suggestions: 'camion' }
  ];
  var BL = { n: 'numBL', l: 'N° de BL', t: 'texte' };
  var OBS = { n: 'observations', l: 'Observations', t: 'long' };

  /** Colonnes techniques ajoutées à chaque feuille d'opérations. */
  var SYSTEME = ['statut', 'version', 'creePar', 'creeLe', 'modifiePar', 'modifieLe'];

  /** `parLigne` : champs propres à chaque article d'une saisie groupée ; les autres sont communs au transport. */
  var TABLES = {
    COMMANDES: { feuille: 'MMI_COMMANDES', module: 'receptions', nom: 'Commande attendue', date: 'datePrevue',
      champs: [
        { n: 'type', l: 'Nature', t: 'liste', valeurs: ['Article', 'Matière première'], req: true },
        { n: 'cle', l: 'Article de DONNE concerné', t: 'article', aide: 'Facultatif pour une matière première.' },
        { n: 'bci', l: 'Affaire BCI', t: 'texte', req: true, suggestions: 'bci' },
        { n: 'of', l: 'N° OF', t: 'texte' },
        { n: 'designation', l: 'Désignation', t: 'texte', req: true },
        { n: 'fournisseur', l: 'Fournisseur', t: 'texte', req: true, suggestions: 'fournisseur' },
        { n: 'numBC', l: 'N° de bon de commande', t: 'texte' },
        { n: 'qteCommandee', l: 'Quantité commandée', t: 'nombre', req: true },
        { n: 'unite', l: 'Unité', t: 'liste', valeurs: ['pièce', 'kg', 'm', 'm²', 'barre', 'tôle'], req: true },
        { n: 'dateCommande', l: 'Date de commande', t: 'date', passe: true },
        { n: 'datePrevue', l: 'Date prévue de réception', t: 'date', req: true },
        OBS ] },

    RECEPTIONS: { feuille: 'MMI_RECEPTIONS', module: 'receptions', nom: 'Réception', date: 'dateReception',
      champs: [
        { n: 'commandeId', l: 'Commande', t: 'ref', table: 'COMMANDES', req: true },
        { n: 'bci', l: 'Affaire BCI', t: 'copie' }, { n: 'of', l: 'N° OF', t: 'copie' }, { n: 'designation', l: 'Désignation', t: 'copie' },
        { n: 'dateReception', l: 'Date de réception', t: 'date', req: true, passe: true },
        { n: 'qte', l: 'Quantité reçue', t: 'nombre', req: true }, BL, OBS ] },

    SOUS_TRAITANCE: { feuille: 'MMI_SOUS_TRAITANCE', module: 'soustraitance', nom: 'Opération de sous-traitance', date: 'dateEnvoi',
      champs: ARTICLE.concat([
        { n: 'sousTraitant', l: 'Sous-traitant', t: 'texte', req: true, suggestions: 'sousTraitant' },
        { n: 'operation', l: 'Opération confiée', t: 'texte', req: true, suggestions: 'operation' },
        { n: 'qte', l: 'Quantité envoyée', t: 'entier', req: true },
        { n: 'dateEnvoi', l: "Date d'envoi", t: 'date', req: true, passe: true },
        { n: 'datePrevue', l: 'Date prévue de retour', t: 'date', req: true }, BL, OBS ]) },

    ST_RETOURS: { feuille: 'MMI_ST_RETOURS', module: 'soustraitance', nom: 'Retour de sous-traitance', date: 'dateReception',
      champs: [
        { n: 'operationId', l: 'Opération', t: 'ref', table: 'SOUS_TRAITANCE', req: true }
      ].concat(ARTICLE.map(function (c) { return { n: c.n, l: c.l, t: 'copie' }; }), [
        { n: 'sousTraitant', l: 'Sous-traitant', t: 'copie' },
        { n: 'dateReception', l: 'Date réelle de réception', t: 'date', req: true, passe: true },
        { n: 'qte', l: 'Quantité reçue', t: 'entier', req: true }, BL, OBS ]) },

    TRT_ENVOIS: { feuille: 'MMI_TRAITEMENT_ENVOIS', module: 'traitement', nom: 'Envoi au traitement', date: 'dateEnvoi', sens: 'Envoi', parLigne: ['cle', 'traitement', 'qte', 'poids'],
      champs: ARTICLE.concat([
        { n: 'traitement', l: 'Destination (traitement)', t: 'liste', valeurs: TRAITEMENTS, req: true },
        { n: 'sousTraitant', l: 'Atelier de traitement', t: 'texte', suggestions: 'sousTraitant' },
        { n: 'dateEnvoi', l: "Date d'envoi", t: 'date', req: true, passe: true },
        { n: 'datePrevue', l: 'Date prévue de retour', t: 'date' },
        { n: 'qte', l: 'Quantité envoyée', t: 'entier', req: true },
        { n: 'poids', l: 'Poids envoyé pesé (kg)', t: 'poids', req: true, aide: 'Poids total de la pesée réelle, pas le poids théorique.' }
      ], TRANSPORT, [
        { n: 'tarifKg', l: 'Tarif (DT/kg)', t: 'calcule' }, { n: 'cout', l: "Coût d'envoi (DT)", t: 'calcule' }, BL, OBS ]) },

    TRT_RECEPTIONS: { feuille: 'MMI_TRAITEMENT_RECEPTIONS', module: 'traitement', nom: 'Réception après traitement', date: 'dateReception', sens: 'Réception', parLigne: ['envoiId', 'qte', 'poids'],
      champs: [
        { n: 'envoiId', l: "Envoi d'origine", t: 'ref', table: 'TRT_ENVOIS', req: true }
      ].concat(ARTICLE.map(function (c) { return { n: c.n, l: c.l, t: 'copie' }; }), [
        { n: 'traitement', l: 'Traitement', t: 'copie' }, { n: 'sousTraitant', l: 'Atelier de traitement', t: 'copie' },
        { n: 'dateReception', l: 'Date de réception', t: 'date', req: true, passe: true },
        { n: 'qte', l: 'Quantité réceptionnée', t: 'entier', req: true },
        { n: 'poids', l: 'Poids réceptionné pesé (kg)', t: 'poids', req: true, aide: 'Poids total de la pesée réelle au retour.' }
      ], TRANSPORT, [
        { n: 'tarifKg', l: 'Tarif (DT/kg)', t: 'calcule' }, { n: 'cout', l: 'Coût de réception (DT)', t: 'calcule' }, BL, OBS ]) },

    TARIFS: { feuille: 'MMI_TARIFS', module: 'couts', nom: 'Tarif', date: 'dateEffet',
      champs: [
        { n: 'traitement', l: 'Traitement', t: 'liste', valeurs: TRAITEMENTS, req: true },
        { n: 'sens', l: 'Sens', t: 'liste', valeurs: ['Envoi', 'Réception'], req: true },
        { n: 'sousTraitant', l: 'Atelier de traitement', t: 'texte', suggestions: 'sousTraitant', aide: 'Laissez vide pour appliquer à tous les ateliers.' },
        { n: 'tarifKg', l: 'Tarif au kg (DT)', t: 'tarif', req: true },
        { n: 'dateEffet', l: "Date d'effet", t: 'date', req: true } ] },

    CLIENTS: { feuille: 'MMI_CLIENTS', module: 'administration', nom: 'Client',
      champs: [ { n: 'code', l: 'Code dans le BCI', t: 'texte', req: true, aide: 'Deuxième partie du BCI. Exemple : 02 pour 25-02-065.' }, { n: 'nom', l: 'Nom du client', t: 'texte', req: true } ] }
  };

  /** Feuilles techniques, gérées uniquement par le serveur. */
  var TECHNIQUES = {
    UTILISATEURS: { feuille: 'MMI_UTILISATEURS', colonnes: ['id', 'email', 'nom', 'role', 'actif', 'sel', 'empreinte', 'jeton', 'creeLe', 'modifieLe'] },
    DROITS:       { feuille: 'MMI_DROITS', colonnes: ['role', 'module', 'droits'] },
    PARAMETRES:   { feuille: 'MMI_PARAMETRES', colonnes: ['cle', 'valeur', 'description'] },
    HISTORIQUE:   { feuille: 'MMI_HISTORIQUE', colonnes: ['date', 'utilisateur', 'action', 'objet', 'refId', 'cle', 'bci', 'of', 'resume', 'detail'] },
    IMAGES:       { feuille: 'MMI_IMAGES', colonnes: ['cle', 'ligne', 'empreinte', 'fichierId', 'majLe'] }
  };

  var PARAMETRES_DEFAUT = [
    ['DELAI_GALVA', 8, "Un article à galvaniser et non exporté apparaît dans Échéances ce nombre de jours avant sa date exigée. Le même délai sert à l'alerte « Envois à prévoir »."],
    ['DELAI_ZINGAGE', 6, "Un article à zinguer et non exporté apparaît dans Échéances ce nombre de jours avant sa date exigée. Le même délai sert à l'alerte « Envois à prévoir »."],
    ['DELAI_BRUT', 2, 'Un article brut et non exporté apparaît dans Échéances ce nombre de jours avant sa date exigée.'],
    ['DELAI_AUTRE', 4, 'Tout autre article non exporté (peinture, inox, colonne Couleur vide…) apparaît dans Échéances ce nombre de jours avant sa date exigée.']
  ];

  function colonnes(table) {
    if (TECHNIQUES[table]) return TECHNIQUES[table].colonnes;
    return ['id'].concat(TABLES[table].champs.map(function (c) { return c.n; }), SYSTEME);
  }

  function feuille(table) { return (TABLES[table] || TECHNIQUES[table]).feuille; }

  /** Contrôle de saisie. Renvoie { valeurs, erreurs } ; les champs inconnus sont ignorés. */
  function valider(table, saisie, aujourdhui) {
    var valeurs = {}, erreurs = {}, C = Calculs;
    TABLES[table].champs.forEach(function (c) {
      if (c.t === 'copie' || c.t === 'calcule') return;
      var brut = saisie[c.n], v;
      var vide = brut === undefined || brut === null || C.texte(brut) === '';
      if (vide) { valeurs[c.n] = ''; if (c.req) erreurs[c.n] = 'Champ obligatoire.'; return; }
      if (c.t === 'date') {
        v = C.jour(brut);
        if (!v) erreurs[c.n] = 'Date invalide.';
        else if (c.passe && v > aujourdhui) erreurs[c.n] = 'La date ne peut pas être dans le futur.';
      } else if (c.t === 'entier' || c.t === 'nombre' || c.t === 'poids' || c.t === 'tarif') {
        v = C.nombre(brut);
        if (v === null) erreurs[c.n] = 'Nombre invalide.';
        else if (c.t === 'tarif' ? v < 0 : v <= 0) erreurs[c.n] = c.t === 'tarif' ? 'Le tarif ne peut pas être négatif.' : 'La valeur doit être supérieure à 0.';
        else if (c.t === 'entier' && Math.floor(v) !== v) erreurs[c.n] = 'Saisissez un nombre entier.';
        else if (v > 1e9) erreurs[c.n] = 'Valeur trop élevée.';
      } else if (c.t === 'liste') {
        v = C.texte(brut);
        if (c.valeurs.indexOf(v) < 0) erreurs[c.n] = 'Valeur non autorisée.';
      } else {
        v = c.t === 'long' ? String(brut).trim() : C.texte(brut);
        if (v.length > (c.t === 'long' ? 1000 : 250)) erreurs[c.n] = 'Texte trop long.';
        if (c.n === 'camion') v = v.toUpperCase();
      }
      valeurs[c.n] = v;
    });
    return { valeurs: valeurs, erreurs: erreurs };
  }

  return { MODULES: MODULES, ROLES: ROLES, DROITS_DEFAUT: DROITS_DEFAUT, TRAITEMENTS: TRAITEMENTS, TABLES: TABLES,
    TECHNIQUES: TECHNIQUES, SYSTEME: SYSTEME, PARAMETRES_DEFAUT: PARAMETRES_DEFAUT, colonnes: colonnes, feuille: feuille, valider: valider };
})();


/* ==========================================================================
 * 00_outils.js
 * ========================================================================== */
/** Outils : affichage sécurisé, formats français, dates. */
var App = { pages: {}, version: '2.1.0' };

(function () {
  'use strict';
  var C = Calculs;

  App.e = function (v) {                                   // échappement HTML systématique
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  };
  App.$ = function (s, r) { return (r || document).querySelector(s); };
  App.$$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  App.el = function (html) { var t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  App.uid = function () {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
  };
  App.attendre = function (fn, ms) { var t; return function () { var a = arguments, o = this; clearTimeout(t); t = setTimeout(function () { fn.apply(o, a); }, ms); }; };

  var nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }), nf2 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }),
    nf3 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 }), nfP = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 });
  var tiret = '—';
  App.f = {
    n: function (v) { return v === null || v === undefined || v === '' ? tiret : nf2.format(v); },
    n0: function (v) { return v === null || v === undefined ? tiret : nf0.format(v); },
    kg: function (v) { return v === null || v === undefined || v === '' ? tiret : nf2.format(v) + ' kg'; },
    dt: function (v) { return v === null || v === undefined || v === '' ? tiret : nf3.format(v) + ' DT'; },
    p: function (v) { return v === null || v === undefined ? tiret : nfP.format(v); },
    d: function (v) { return v ? v.slice(8, 10) + '/' + v.slice(5, 7) + '/' + v.slice(0, 4) : tiret; },
    dh: function (v) { return v ? App.f.d(v) + (v.length > 11 ? ' ' + v.slice(11, 16) : '') : tiret; },
    mois: function (m) { return ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'][+m.slice(5, 7) - 1] + ' ' + m.slice(2, 4); },
    moisLong: function (m) { return ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'][+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4); },
    pl: function (n, s, p) { return nf0.format(n) + ' ' + (n > 1 ? (p || s + 's') : s); }
  };

  /* Icônes (trait 1.7, grille 24) */
  var P = {
    tableau: 'M4 13h6V4H4zM14 20h6V4h-6zM4 20h6v-4H4z', affaires: 'M3 7h6l2 2h10v10H3zM3 11h18', articles: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
    receptions: 'M12 3v11M8 10l4 4 4-4M4 15v5h16v-5', camion: 'M2 6h12v10H2zM14 10h4l4 3.5V16h-8M6.5 19a2 2 0 100-4 2 2 0 000 4zM17.5 19a2 2 0 100-4 2 2 0 000 4z',
    soustraitance: 'M4 7h11l-3-3M20 17H9l3 3M4 7v3M20 17v-3', traitement: 'M6 3h12M8 3v5l-4 9a3 3 0 003 4h10a3 3 0 003-4l-4-9V3M6.5 14h11', rapports: 'M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h7',
    alertes: 'M12 4l9 16H3zM12 10v4M12 17v.5', echeances: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4', historique: 'M12 7v5l3 2M4 12a8 8 0 108-8 8 8 0 00-7 4M4 4v4h4', administration: 'M12 15a3 3 0 100-6 3 3 0 000 6zM12 2v3M12 19v3M4.9 4.9L7 7M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1',
    recherche: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l5 5', plus: 'M12 5v14M5 12h14', croix: 'M6 6l12 12M18 6L6 18', menu: 'M4 7h16M4 12h16M4 17h16', actualiser: 'M20 11a8 8 0 10-2.3 6M20 5v6h-6',
    imprimer: 'M7 9V3h10v6M7 17H4V9h16v8h-3M7 14h10v7H7z', pdf: 'M6 3h9l4 4v14H6zM15 3v4h4M12 10v7M9 14l3 3 3-3', excel: 'M4 4h16v16H4zM4 10h16M10 4v16', crayon: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
    supprimer: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', droite: 'M9 5l7 7-7 7', gauche: 'M15 5l-7 7 7 7', bas: 'M5 9l7 7 7-7', utilisateur: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0', sortie: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9',
    image: 'M4 5h16v14H4zM8.5 11a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM4 17l5-5 4 4 3-3 4 4', zoomPlus: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l5 5M11 8v6M8 11h6', zoomMoins: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l5 5M8 11h6', ok: 'M5 12l5 5L20 7', installer: 'M12 4v10M8 10l4 4 4-4M5 20h14'
  };
  App.ic = function (n, t) { return '<svg class="ic" viewBox="0 0 24 24" width="' + (t || 18) + '" height="' + (t || 18) + '" aria-hidden="true"><path d="' + (P[n] || P.articles) + '"/></svg>'; };

  /** Logo : section d'un profilé en I (l'acier de construction). */
  // Logo complet (694 × 371). Dans la barre latérale, la feuille de style ne montre que l'emblème et « MMI LOGISTIQUE » : le reste y serait illisible.
  App.LOGO = 'data:image/webp;base64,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';
  App.logo = function (classe) { return '<img class="' + classe + '" src="' + App.LOGO + '" width="694" height="371" alt="MMI Logistique, Moderne Metal International">'; };

  /* Fragments récurrents */
  App.badge = function (def, plus) { return '<span class="badge t-' + def.ton + '">' + App.e(def.libelle) + (plus ? ' <b>' + App.e(plus) + '</b>' : '') + '</span>'; };
  App.badgeStatut = function (a) { return App.badge(C.STATUTS[a.statut], a.statut === 'RETOUR_RETARD' ? a.joursRetard + ' j' : ''); };
  App.badgeEtat = function (s) { return App.badge(C.ETATS[s.etat], s.joursRetard ? (s.complet ? '+' : '') + s.joursRetard + ' j' : ''); };
  App.jauge = function (v, ton) {
    if (v === null || v === undefined) return '<span class="doux">—</span>';
    var pc = Math.max(0, Math.min(100, v * 100));
    return '<span class="jauge" title="' + App.f.p(v) + '"><i class="t-' + (ton || (v >= 1 ? 'succes' : 'info')) + '" style="width:' + pc.toFixed(1) + '%"></i></span><span class="jauge-v">' + App.f.p(v) + '</span>';
  };
  App.lienBci = function (b) { return b ? '<a href="#/affaire/' + encodeURIComponent(C.sansAccent(b)) + '">' + App.e(b) + '</a>' : '<span class="doux">—</span>'; };
  /** Fiche d'un article : dans son OF s'il en a un, sinon fiche seule. */
  App.urlArticle = function (a) { return a.of ? '#/of/' + encodeURIComponent(a.of) + (a.cle ? '/' + a.cle : '') : '#/article/' + a.cle; };
  App.lienOf = function (a) {
    return a.of ? '<a href="' + App.urlArticle(a) + '">' + App.e(a.of) + '</a>' : a.cle ? '<a class="doux" href="#/article/' + encodeURIComponent(a.cle) + '" title="Aucun N° OF dans DONNE : ouvrir la fiche de l\'article">sans OF</a>' : '<span class="doux">—</span>';
  };
  App.vide = function (titre, texte, action) { return '<div class="vide"><strong>' + App.e(titre) + '</strong><p>' + App.e(texte || '') + '</p>' + (action || '') + '</div>'; };
})();


/* ==========================================================================
 * 01_api.js
 * ========================================================================== */
/** Communication avec Google Apps Script : intégrée (google.script.run) ou distante (GitHub Pages). */
(function () {
  'use strict';
  var integre = typeof google !== 'undefined' && google.script && google.script.run;
  var memoire = {};
  App.stock = {                                            // le stockage peut être bloqué dans l'iframe Google
    lire: function (k) { try { return localStorage.getItem('mmi.' + k); } catch (e) { return memoire[k] || null; } },
    ecrire: function (k, v) { memoire[k] = v; try { if (v === null) localStorage.removeItem('mmi.' + k); else localStorage.setItem('mmi.' + k, v); } catch (e) { /* mémoire seule */ } }
  };
  App.integre = !!integre;
  App.url = function () { return (window.MMI_CONFIG && window.MMI_CONFIG.URL_API) || ''; };

  function envoyer(texte) {
    if (integre) return new Promise(function (ok, ko) { google.script.run.withSuccessHandler(ok).withFailureHandler(ko).api(texte); });
    if (!App.url()) return Promise.reject(new Error("L'adresse du serveur n'est pas renseignée dans config.js."));
    var stop = new AbortController(), t = setTimeout(function () { stop.abort(); }, 60000);
    // text/plain : évite la requête préalable CORS, non prise en charge par Apps Script.
    return fetch(App.url(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: texte, redirect: 'follow', signal: stop.signal })
      .then(function (r) { if (!r.ok) throw new Error('code ' + r.status); return r.text(); }).finally(function () { clearTimeout(t); });
  }

  var LECTURES = { charger: 1, version: 1, images: 1, historique: 1, etatImages: 1, utilisateurs: 1, diagnostic: 1 };

  /** Appel d'une action. Les lectures sont retentées ; les écritures portent un identifiant qui empêche tout doublon. */
  App.api = function (action, params, essai) {
    essai = essai || 1;
    return envoyer(JSON.stringify({ action: action, jeton: App.stock.lire('jeton'), version: App.version, params: params || {} })).then(function (t) {
      var r; try { r = JSON.parse(t); } catch (e) { throw new Error('Réponse illisible du serveur.'); }
      if (r.ok) return r.data;
      var er = new Error(r.message); er.code = r.code; er.details = r.details;
      if (r.code === 'SESSION' && action !== 'connexion') App.deconnecter(r.message);
      throw er;
    }, function (x) {
      if ((LECTURES[action] || /^enregistrer(Lot)?$/.test(action)) && essai < 3) {
        return new Promise(function (ok) { setTimeout(ok, 900 * essai); }).then(function () { return App.api(action, params, essai + 1); });
      }
      var er = new Error('Connexion au serveur impossible. Vérifiez votre réseau puis réessayez.'); er.code = 'RESEAU'; er.origine = x;
      throw er;
    });
  };

  /* Petit cache local (IndexedDB) pour un second démarrage immédiat. Vidé à la déconnexion. */
  var base = null;
  function ouvrir() {
    if (base) return base;
    base = new Promise(function (ok) {
      try {
        var q = indexedDB.open('mmi-logistique', 1);
        q.onupgradeneeded = function () { q.result.createObjectStore('c'); };
        q.onsuccess = function () { ok(q.result); }; q.onerror = function () { ok(null); };
      } catch (e) { ok(null); }
    });
    return base;
  }
  function op(mode, fn) {
    return ouvrir().then(function (d) {
      if (!d) return null;
      return new Promise(function (ok) { try { var s = d.transaction('c', mode).objectStore('c'), q = fn(s); q.onsuccess = function () { ok(q.result === undefined ? null : q.result); }; q.onerror = function () { ok(null); }; } catch (e) { ok(null); } });
    });
  }
  App.cache = {
    lire: function (k) { return op('readonly', function (s) { return s.get(k); }); },
    ecrire: function (k, v) { return op('readwrite', function (s) { return s.put(v, k); }); },
    vider: function () { return op('readwrite', function (s) { return s.clear(); }); }
  };
})();


/* ==========================================================================
 * 02_etat.js
 * ========================================================================== */
/** État de l'application : données, recalcul, synchronisation. */
(function () {
  'use strict';
  var C = Calculs;
  App.etat = { utilisateur: null, donne: null, mvt: null, ref: null, img: { version: '', parCle: {} }, jour: '', M: null, sync: null };
  var S = App.etat;

  App.peut = function (module, droit) { return !!S.utilisateur && (S.utilisateur.droits[module] || '').indexOf(droit || 'V') >= 0; };

  function deplier(l) {
    return l.map(function (t) { return { ligne: t[0], cle: t[1], bci: t[2], of: t[3], article: t[4], qte: t[5], couleur: t[6], dateExigee: t[7], dateReelle: t[8], poidsAvant: t[9], poidsApres: t[10], anomalies: t[11] ? t[11].split(',') : [] }; });
  }

  App.recalculer = function () {
    S.M = C.construire({ articles: S.donne.objets, mouvements: S.mvt.tables, parametres: S.ref.parametres, clients: S.ref.clients }, S.jour);
    // Un profil sans accès à un module ne voit pas ses alertes.
    S.M.alertes = S.M.alertes.filter(function (a) { return App.peut(C.TYPES_ALERTE[a.type].module) && (a.type !== 'TARIF_MANQUANT' || App.peut('couts')); });
    App.emettre();
  };

  var abonnes = [];
  App.surChangement = function (fn) { abonnes.push(fn); };
  App.emettre = function () { abonnes.forEach(function (f) { f(); }); };

  /** Charge uniquement ce qui a changé. */
  App.charger = function (options) {
    options = options || {};
    var p = { forcer: !!options.forcer };
    if (S.donne) p.donne = S.donne.version;
    if (S.mvt) p.mvt = S.mvt.version;
    if (S.img.version) p.img = S.img.version;
    return App.api('charger', p).then(function (r) {
      S.jour = r.jour; S.versionCode = r.versionCode || ''; S.colImage = r.colImage || 'D'; S.utilisateur = r.utilisateur; S.ref = r.ref;
      if (r.donne) { r.donne.objets = deplier(r.donne.articles); S.donne = r.donne; App.cache.ecrire('donne', { version: r.donne.version, articles: r.donne.articles, lignes: r.donne.lignes, vides: r.donne.vides, ecarts: r.donne.ecarts, luLe: r.donne.luLe, qui: r.utilisateur.id }); }
      if (r.mvt) S.mvt = r.mvt;
      if (r.img) S.img = r.img;
      S.sync = new Date();
      App.recalculer();
    });
  };

  /** Démarrage : reprend DONNE du cache local si le serveur confirme qu'elle n'a pas changé. */
  App.demarrerDonnees = function () {
    return App.cache.lire('donne').then(function (d) {
      if (d && d.articles) { d.objets = deplier(d.articles); S.donne = d; }
      return App.charger();
    });
  };

  /** Interroge le serveur toutes les 60 s quand l'onglet est visible. */
  App.surveiller = function () {
    clearInterval(App._veille);
    App._veille = setInterval(function () {
      if (document.hidden || !S.utilisateur || App.occupe) return;
      App.api('version').then(function (v) {
        if (v.mvt !== S.mvt.version || v.donne !== S.donne.version || v.ref !== S.ref.version || v.img !== S.img.version || v.jour !== S.jour) return App.charger();
        S.sync = new Date(); App.majSync();
      }).catch(function () { App.majSync(true); });
    }, 60000);
  };

  /** Enregistre une opération et met à jour l'écran sans tout recharger. */
  App.enregistrer = function (action, params) {
    App.occupe = true;
    return App.api(action, params).then(function (r) {
      App.occupe = false;
      if (!r.table) return App.charger().then(function () { return r; });
      if (r.recharger || r.avantMvt !== S.mvt.version) { return App.charger().then(function () { return r; }); }
      var l = S.mvt.tables[r.table];
      (r.lignes || [r.ligne]).forEach(function (x) { var i = l.findIndex(function (y) { return y.id === x.id; }); if (i >= 0) l[i] = x; else l.push(x); });
      S.mvt.version = r.versionMvt; S.sync = new Date();
      App.recalculer();
      return r;
    }, function (e) {
      App.occupe = false;
      if (e.code === 'CONFLIT') App.charger().catch(function () { });
      throw e;
    });
  };

  /* Filtres partagés entre les pages */
  App.filtres = { bci: '', client: '', statut: '', du: '', au: '', texte: '' };
  App.filtrer = function (articles, f) {
    f = f || App.filtres;
    var b = C.sansAccent(f.bci || ''), mots = C.sansAccent(f.texte || '').split(' ').filter(Boolean);
    return articles.filter(function (a) {
      if (b && C.sansAccent(a.bci).indexOf(b) < 0) return false;
      if (f.client && (a.client || '(non identifié)') !== f.client) return false;
      if (f.du && (!a.dateExigee || a.dateExigee < f.du)) return false;
      if (f.au && (!a.dateExigee || a.dateExigee > f.au)) return false;
      if (f.statut) {
        if (f.statut === 'CHEZ') { if (!(a.qteChez > 0)) return false; }
        else if (a.statut !== f.statut) return false;
      }
      return mots.every(function (m) { return a.recherche.indexOf(m) >= 0; });
    });
  };
  App.clientDe = function (bci) { var a = S.M.parBci[C.sansAccent(bci)]; return a && a.client || '(non identifié)'; };
  /** Même filtre appliqué à une liste d'opérations ; `champ` = date utilisée pour la période. */
  App.filtrerOps = function (l, champ, f) {
    var b = C.sansAccent(f.bci || '');
    return l.filter(function (o) {
      var d = o[champ] || '';
      return (!b || C.sansAccent(o.bci).indexOf(b) >= 0) && (!f.client || App.clientDe(o.bci) === f.client) && (!f.du || d >= f.du) && (!f.au || (d && d <= f.au));
    });
  };
  App.listeClients = function () {
    var v = {}; S.M.articles.forEach(function (a) { v[a.client || '(non identifié)'] = 1; });
    return Object.keys(v).sort(function (a, b) { return a.localeCompare(b, 'fr'); });
  };
  /** Valeurs déjà saisies, proposées dans les formulaires. */
  App.suggestions = function (champ) {
    var v = {}, t = S.mvt.tables;
    if (champ === 'bci') return S.M.affaires.map(function (a) { return a.bci; });
    Object.keys(t).forEach(function (k) { t[k].forEach(function (r) { if (r[champ]) v[r[champ]] = 1; }); });
    (S.ref.tarifs || []).forEach(function (r) { if (r[champ]) v[r[champ]] = 1; });
    return Object.keys(v).sort();
  };
})();


/* ==========================================================================
 * 03_composants.js
 * ========================================================================== */
/** Composants : notifications, fenêtres, tableaux, onglets, filtres. */
(function () {
  'use strict';
  var e = App.e, f = App.f;

  /* ---------- Notifications ---------- */
  App.notifier = function (texte, ton, duree) {
    var z = App.$('#notifications');
    var n = App.el('<div class="notif t-' + (ton || 'succes') + '" role="' + (ton === 'danger' ? 'alert' : 'status') + '">' + App.ic(ton === 'danger' || ton === 'alerte' ? 'alertes' : 'ok', 18) + '<span>' + e(texte) + '</span><button type="button" aria-label="Fermer">' + App.ic('croix', 14) + '</button></div>');
    var fermer = function () { n.remove(); if (!z.children.length && z.hidePopover) { try { z.hidePopover(); } catch (x) { /* déjà fermé */ } } };
    n.lastElementChild.onclick = fermer;
    z.appendChild(n);
    if (z.showPopover) { try { z.hidePopover(); } catch (x) { /* fermé */ } try { z.showPopover(); } catch (x) { /* non pris en charge */ } }
    setTimeout(fermer, duree || (ton === 'danger' ? 9000 : 5000));
  };
  App.erreur = function (x) { if (x && x.code !== 'SESSION') App.notifier(x.message || String(x), 'danger'); };

  /* ---------- Fenêtre modale ---------- */
  App.fenetre = function (o) {
    var d = App.el('<dialog class="fenetre ' + (o.classe || '') + '"><header><h2>' + e(o.titre) + '</h2><button type="button" class="b-ic" data-fermer aria-label="Fermer">' + App.ic('croix') + '</button></header><div class="corps"></div>' + (o.pied ? '<footer>' + o.pied + '</footer>' : '') + '</dialog>');
    var corps = App.$('.corps', d);
    if (typeof o.corps === 'string') corps.innerHTML = o.corps; else corps.appendChild(o.corps);
    document.body.appendChild(d);
    d.fermer = function () { if (d.open) d.close(); };
    d.addEventListener('close', function () { d.remove(); if (o.surFermer) o.surFermer(); });
    d.addEventListener('click', function (ev) { if (ev.target.closest('[data-fermer]')) d.fermer(); });
    d.addEventListener('cancel', function (ev) { if (d.dataset.occupe) ev.preventDefault(); });
    d.showModal();
    App.images.activer(d);
    return d;
  };

  App.confirmer = function (o) {
    return new Promise(function (ok) {
      var rep = null;
      var d = App.fenetre({ titre: o.titre, classe: 'petite', corps: '<p>' + e(o.texte) + '</p>' + (o.motif ? '<label class="champ"><span>Motif (facultatif)</span><input type="text" maxlength="200" data-motif></label>' : ''),
        pied: '<button type="button" class="b" data-fermer>' + e(o.non || 'Retour') + '</button><button type="button" class="b ' + (o.danger ? 'b-danger' : 'b-p') + '" data-oui>' + e(o.oui) + '</button>', surFermer: function () { ok(rep); } });
      App.$('[data-oui]', d).onclick = function () { rep = { motif: o.motif ? App.$('[data-motif]', d).value : '' }; d.fermer(); };
    });
  };

  /* ---------- Tableau interactif ---------- */
  /**
   * colonnes : { t titre, v(l) valeur brute (tri + Excel), h(l) HTML, al 'd'|'c', x classe, sansExport }
   */
  var memoTables = {};
  App.oublierTables = function () { memoTables = {}; };
  App.table = function (o) {
    var memo = o.memo ? (memoTables[o.memo] = memoTables[o.memo] || {}) : {}, lignes = o.lignes, parPage = o.parPage || 50;
    var z = App.el('<div class="table-bloc"></div>'), page = memo.n === lignes.length ? memo.page || 0 : 0, tri = memo.tri || o.tri || null;
    if (tri && tri.t) tri = { i: o.colonnes.findIndex(function (c) { return c.t === tri.t; }), sens: tri.sens };   // tri initial désigné par le titre de colonne
    if (tri && !o.colonnes[tri.i]) tri = null;
    function trier() {
      if (!tri) return lignes;
      var col = o.colonnes[tri.i], s = tri.sens;
      return lignes.map(function (l, i) { return [col.v(l), i, l]; }).sort(function (a, b) {
        var x = a[0], y = b[0], vx = x === null || x === undefined || x === '', vy = y === null || y === undefined || y === '';
        if (vx || vy) return vx && vy ? a[1] - b[1] : vx ? 1 : -1;
        var r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'fr', { numeric: true });
        return (r * s) || a[1] - b[1];
      }).map(function (t) { return t[2]; });
    }
    var ordre = trier();
    function dessiner() {
      memo.page = page; memo.tri = tri; memo.n = lignes.length;
      if (!lignes.length) { z.innerHTML = o.vide || App.vide('Aucune ligne', 'Aucun élément ne correspond à ces critères.'); return; }
      var nb = Math.ceil(ordre.length / parPage); page = Math.min(page, nb - 1);
      var vue = ordre.slice(page * parPage, (page + 1) * parPage);
      z.innerHTML = '<div class="defile" tabindex="0" role="region" aria-label="' + e(o.nom || 'Tableau') + '"><table class="' + (o.clic ? 'cliquable' : '') + '"><thead><tr>' + o.colonnes.map(function (c, i) {
        var actif = tri && tri.i === i;
        return '<th class="' + (c.al ? 'al-' + c.al : '') + ' ' + (c.x || '') + '"' + (actif ? ' aria-sort="' + (tri.sens > 0 ? 'ascending' : 'descending') + '"' : '') + '>' + (c.v && !c.sansTri ? '<button type="button" data-tri="' + i + '">' + e(c.t) + '<i>' + (actif ? (tri.sens > 0 ? '▲' : '▼') : '') + '</i></button>' : e(c.t)) + '</th>';
      }).join('') + '</tr></thead><tbody>' + vue.map(function (l, i) {
        return '<tr data-i="' + (page * parPage + i) + '">' + o.colonnes.map(function (c) { return '<td class="' + (c.al ? 'al-' + c.al : '') + ' ' + (c.x || '') + '" data-l="' + e(c.t) + '">' + (c.h ? c.h(l) : e(c.v(l) === null || c.v(l) === undefined || c.v(l) === '' ? '—' : c.v(l))) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody>' + (o.total ? '<tfoot><tr>' + o.total(lignes).map(function (t, i) { return '<td class="' + (o.colonnes[i].al ? 'al-' + o.colonnes[i].al : '') + ' ' + (o.colonnes[i].x || '') + '">' + t + '</td>'; }).join('') + '</tr></tfoot>' : '') + '</table></div>' +
        '<div class="table-pied"><span>' + (nb > 1 ? f.n0(page * parPage + 1) + ' à ' + f.n0(Math.min(ordre.length, (page + 1) * parPage)) + ' sur ' : '') + f.pl(ordre.length, o.unite || 'ligne') + '</span><span class="pager">' +
        (o.export ? '<button type="button" class="b b-s" data-excel>' + App.ic('excel', 15) + 'Excel</button>' : '') +
        (nb > 1 ? '<button type="button" class="b-ic" data-page="-1" aria-label="Page précédente"' + (page ? '' : ' disabled') + '>' + App.ic('gauche', 16) + '</button><span>Page ' + (page + 1) + ' / ' + nb + '</span><button type="button" class="b-ic" data-page="1" aria-label="Page suivante"' + (page < nb - 1 ? '' : ' disabled') + '>' + App.ic('droite', 16) + '</button>' : '') + '</span></div>';
      App.images.activer(z);
      var df = z.firstElementChild, marquer = function () { df.classList.toggle('deborde', df.scrollLeft + df.clientWidth < df.scrollWidth - 2); };
      df.addEventListener('scroll', marquer, { passive: true });
      if (window.ResizeObserver) new ResizeObserver(marquer).observe(df); else setTimeout(marquer, 0);
    }
    z.addEventListener('click', function (ev) {
      var t;
      if ((t = ev.target.closest('[data-tri]'))) { var i = +t.dataset.tri; tri = { i: i, sens: tri && tri.i === i ? -tri.sens : 1 }; ordre = trier(); page = 0; dessiner(); return; }
      if ((t = ev.target.closest('[data-page]'))) { page += +t.dataset.page; dessiner(); z.scrollIntoView({ block: 'nearest' }); return; }
      if (ev.target.closest('[data-excel]')) { App.excelTable(o.export, o.colonnes, ordre); return; }
      if ((t = ev.target.closest('tr[data-i]'))) {
        var l = ordre[+t.dataset.i], act = ev.target.closest('[data-act]');
        if (act) { if (o.actions && o.actions[act.dataset.act]) o.actions[act.dataset.act](l); return; }
        if (o.clic && !ev.target.closest('a,button,input')) o.clic(l);
      }
    });
    dessiner();
    return z;
  };

  /* ---------- Onglets / segments ---------- */
  App.segments = function (items, actif, choisir, nom) {
    var z = App.el('<div class="segments" role="tablist" aria-label="' + e(nom || 'Vues') + '">' + items.map(function (i) {
      return '<button type="button" role="tab" aria-selected="' + (i.id === actif) + '" data-id="' + e(i.id) + '">' + e(i.t) + (i.n !== undefined ? '<b>' + f.n0(i.n) + '</b>' : '') + '</button>';
    }).join('') + '</div>');
    z.addEventListener('click', function (ev) { var b = ev.target.closest('button'); if (b) choisir(b.dataset.id); });
    return z;
  };

  /* ---------- Barre de filtres ---------- */
  App.STATUTS_FILTRE = [['', 'Tous les statuts'], ['A_ENVOYER', 'À envoyer'], ['A_COMPLETER', 'Reste à envoyer'], ['CHEZ', 'Chez l\'atelier (tous)'], ['EN_TRAITEMENT', 'En traitement'], ['RETOUR_PARTIEL', 'Partiellement reçu'], ['RETOUR_RETARD', 'Retour en retard'], ['TRAITE', 'Traité'], ['HORS_SUIVI', 'Sans envoi']];
  /** o : { sans:['statut','dates','client'], dates:'libellé', texte:'invite', surChangement(filtres) }. `barre.f()` renvoie les filtres affichés. */
  App.barreFiltres = function (o) {
    var F = App.filtres, sans = o.sans || [], opt = function (v, l, a) { return '<option value="' + e(v) + '"' + (v === a ? ' selected' : '') + '>' + e(l) + '</option>'; };
    var z = App.el('<form class="filtres" onsubmit="return false">' +
      (o.texte ? '<label class="champ c-texte"><span>Recherche</span><input type="search" name="texte" placeholder="' + e(o.texte) + '" value="' + e(F.texte) + '" autocomplete="off"></label>' : '') +
      '<label class="champ c-bci"><span>Affaire BCI</span><input type="search" name="bci" list="liste-bci" placeholder="25-02-065" value="' + e(F.bci) + '" autocomplete="off"></label>' +
      (sans.indexOf('client') >= 0 ? '' : '<label class="champ c-client"><span>Client</span><select name="client">' + opt('', 'Tous les clients', F.client) + App.listeClients().map(function (c) { return opt(c, c, F.client); }).join('') + '</select></label>') +
      (sans.indexOf('dates') >= 0 ? '' : '<label class="champ c-date"><span>' + e(o.dates || 'Date exigée') + ' du</span><input type="date" name="du" value="' + e(F.du) + '"></label><label class="champ c-date"><span>au</span><input type="date" name="au" value="' + e(F.au) + '"></label>') +
      (sans.indexOf('statut') >= 0 ? '' : '<label class="champ c-statut"><span>Statut</span><select name="statut">' + App.STATUTS_FILTRE.map(function (s) { return opt(s[0], s[1], F.statut); }).join('') + '</select></label>') +
      '<button type="button" class="b b-s" data-effacer>Effacer</button><datalist id="liste-bci">' + App.etat.M.affaires.map(function (a) { return '<option value="' + e(a.bci) + '">'; }).join('') + '</datalist></form>');
    z.f = function () { var v = {}; App.$$('[name]', z).forEach(function (i) { v[i.name] = F[i.name]; }); return v; };
    var actif = function () { var v = z.f(); App.$('[data-effacer]', z).hidden = !Object.keys(v).some(function (k) { return v[k]; }); };
    z.addEventListener('input', App.attendre(function () { App.$$('[name]', z).forEach(function (i) { F[i.name] = i.value; }); actif(); o.surChangement(z.f()); }, 200));
    App.$('[data-effacer]', z).onclick = function () { App.$$('[name]', z).forEach(function (i) { F[i.name] = i.value = ''; }); actif(); o.surChangement(z.f()); };
    actif();
    return z;
  };

  /* ---------- Fragments de page ---------- */
  App.entete = function (o) {
    return '<header class="page-tete"><div>' + (o.fil ? '<nav class="fil">' + o.fil + '</nav>' : '') + '<h1>' + o.titre + '</h1>' + (o.sous ? '<p>' + o.sous + '</p>' : '') + '</div><div class="actions">' + (o.actions || '') + '</div></header>';
  };
  App.kpi = function (k) {
    var c = '<span class="kpi-l">' + e(k.l) + '</span><strong>' + k.v + '</strong>' + (k.s ? '<small>' + k.s + '</small>' : '');
    return k.lien ? '<a class="kpi ' + (k.ton ? 'k-' + k.ton : '') + '" href="' + k.lien + '">' + c + '</a>' : '<div class="kpi ' + (k.ton ? 'k-' + k.ton : '') + '">' + c + '</div>';
  };
  App.bouton = function (module, droit, texte, attr, classe, ic) { return App.peut(module, droit) ? '<button type="button" class="b ' + (classe || '') + '" ' + attr + '>' + App.ic(ic || 'plus', 16) + e(texte) + '</button>' : ''; };
  App.paires = function (l) { return '<dl class="paires">' + l.filter(Boolean).map(function (p) { return '<div><dt>' + e(p[0]) + '</dt><dd>' + p[1] + '</dd></div>'; }).join('') + '</dl>'; };
})();


/* ==========================================================================
 * 04_images.js
 * ========================================================================== */
/** Images des articles : miniatures à la demande, cache local, visionneuse avec zoom. */
(function () {
  'use strict';
  var e = App.e, memo = {}, attente = {}, file = [], minuterie = null, obs = null;

  var MOTIFS = {
    N: 'Lien non reconnu dans DONNE',
    A: 'Image à copier : Administration › Images',
    E: 'Image illisible dans DONNE',
    illisible: 'Image inaccessible : vérifiez le lien et le partage du fichier Drive'
  };
  /** Les liens Drive existent en deux tailles : vignette, ou grande image (« @g »). */
  function reference(cle, grande) { var id = App.etat.img.parCle[cle]; return !id || /^[AEN]$/.test(id) ? '' : id + (grande && /^L:/.test(id) ? '@g' : ''); }

  /** Dit pourquoi il n'y a pas d'image, avec la cellule exacte à vérifier. */
  function motif(a) {
    var code = App.etat.img.parCle[a.cle], cellule = a.ligne ? App.etat.colImage + a.ligne : '';
    if (!code) return 'Aucune image dans DONNE' + (cellule ? ' : cellule ' + cellule + ' vide' : '');
    return MOTIFS[code] + (code === 'N' && cellule ? ' : cellule ' + cellule : '');
  }

  function appliquer(img, src) {
    if (!img.isConnected && !img.dataset.garder) return;
    var z = img.parentElement;
    if (src) { img.src = src; z.classList.add('chargee'); return; }
    z.classList.add('absente'); z.title = MOTIFS.illisible;
    if (z.classList.contains('grande') && !App.$('em', z)) z.appendChild(App.el('<em>' + MOTIFS.illisible + '</em>'));
  }
  function demander(id) {
    if (memo[id]) return Promise.resolve(memo[id]);
    if (attente[id]) return attente[id].p;
    var a = {}; a.p = new Promise(function (ok) { a.ok = ok; }); attente[id] = a;
    App.cache.lire('img:' + id).then(function (s) {
      if (s) { memo[id] = s; a.ok(s); delete attente[id]; return; }
      file.push(id); clearTimeout(minuterie); minuterie = setTimeout(vider, 60);
    });
    return a.p;
  }
  function vider() {                                       // regroupe les demandes : 12 images par appel
    while (file.length) (function (lot) {
      App.api('images', { ids: lot }).then(function (r) { return r.images; }, function () { return {}; }).then(function (m) {
        lot.forEach(function (id) {
          var s = m[id] || null; if (s) { memo[id] = s; App.cache.ecrire('img:' + id, s); }
          if (attente[id]) { attente[id].ok(s); delete attente[id]; }
        });
      });
    })(file.splice(0, 12));
  }

  App.images = {
    /** Vignette d'un article (image de remplacement si DONNE n'en contient pas). */
    vignette: function (a, classe) {
      var id = reference(a.cle, classe === 'grande'), texte = e(motif(a));
      if (!id) return '<span class="vignette sans ' + (classe || '') + '" title="' + texte + '">' + App.ic('image', classe === 'grande' ? 34 : 18) + (classe === 'grande' ? '<em>' + texte + '</em>' : '') + '</span>';
      return '<button type="button" class="vignette ' + (classe || '') + '" data-zoom="' + e(a.cle) + '" aria-label="Agrandir l\'image : ' + e(a.article) + '"><img alt="" data-src="' + e(id) + '"></button>';
    },
    activer: function (racine) {
      if (!obs) obs = new IntersectionObserver(function (l) { l.forEach(function (x) { if (x.isIntersecting) { obs.unobserve(x.target); demander(x.target.dataset.src).then(function (s) { appliquer(x.target, s); }); } }); }, { rootMargin: '250px' });
      App.$$('img[data-src]:not([src])', racine).forEach(function (i) { if (memo[i.dataset.src]) appliquer(i, memo[i.dataset.src]); else obs.observe(i); });
    },
    reference: reference,
    obtenir: function (cle) { var id = reference(cle, true); return id ? demander(id) : Promise.resolve(null); },
    vider: function () { memo = {}; },

    /** Administrateur : lit la cellule en direct et montre ce que Google Drive répond. */
    controler: function (a) {
      var d = App.fenetre({ titre: 'Contrôle de l\'image', corps: '<p class="doux">Lecture de la cellule et du fichier…</p>', pied: '<button type="button" class="b" data-fermer>Fermer</button>' });
      App.api('testerImage', { cle: a.cle }).then(function (r) {
        var z = App.$('.corps', d); if (!z) return;
        z.innerHTML = '<table class="simple"><tbody>' + r.etapes.map(function (x) { return '<tr><td>' + e(x.t) + '</td><td>' + App.badge(x.ok ? { libelle: 'Correct', ton: 'succes' } : { libelle: 'À corriger', ton: 'danger' }) + '</td><td class="coupe">' + e(x.v) + '</td></tr>'; }).join('') + '</tbody></table><p class="note t-info">' + App.ic('alertes', 16) + '<span>' + e(r.conseil) + '</span></p>';
      }).catch(function (x) { d.fermer(); App.erreur(x); });
    },

    ouvrir: function (cle) {
      var a = App.etat.M.parCle[cle]; if (!a) return;
      var d = App.fenetre({ titre: a.article, classe: 'visionneuse', corps: '<div class="scene"><img alt="' + e(a.article) + '" draggable="false"><p class="scene-info">Chargement de l\'image…</p></div>',
        pied: '<span class="doux">BCI ' + e(a.bci) + (a.of ? ' · OF ' + e(a.of) : '') + ' · Qte ' + App.f.n(a.qte) + '</span><span class="zoom"><button type="button" class="b-ic" data-z="-" aria-label="Réduire">' + App.ic('zoomMoins') + '</button><output>100 %</output><button type="button" class="b-ic" data-z="+" aria-label="Agrandir">' + App.ic('zoomPlus') + '</button><button type="button" class="b b-s" data-z="0">Ajuster</button></span>' });
      var sc = App.$('.scene', d), im = App.$('img', sc), z = 1, x = 0, y = 0, prise = null, pts = {}, ecart = 0;
      var maj = function () { if (z <= 1) { x = 0; y = 0; } im.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + z + ')'; App.$('output', d).textContent = Math.round(z * 100) + ' %'; sc.classList.toggle('deplacable', z > 1); };
      var zoomer = function (k, cx, cy) { var r = sc.getBoundingClientRect(), n = Math.min(8, Math.max(1, z * k)), px = (cx === undefined ? 0 : cx - r.left - r.width / 2), py = (cy === undefined ? 0 : cy - r.top - r.height / 2); x = px - (px - x) * n / z; y = py - (py - y) * n / z; z = n; maj(); };
      App.images.obtenir(cle).then(function (s) { var i = App.$('.scene-info', d); if (!i) return; if (s) { im.src = s; i.remove(); } else i.textContent = "L'image n'a pas pu être chargée."; });
      d.addEventListener('click', function (ev) { var b = ev.target.closest('[data-z]'); if (!b) return; if (b.dataset.z === '0') { z = 1; maj(); } else zoomer(b.dataset.z === '+' ? 1.4 : 1 / 1.4); });
      sc.addEventListener('wheel', function (ev) { ev.preventDefault(); zoomer(ev.deltaY < 0 ? 1.2 : 1 / 1.2, ev.clientX, ev.clientY); }, { passive: false });
      sc.addEventListener('dblclick', function (ev) { if (z > 1) { z = 1; maj(); } else zoomer(2.5, ev.clientX, ev.clientY); });
      sc.addEventListener('pointerdown', function (ev) { pts[ev.pointerId] = ev; sc.setPointerCapture(ev.pointerId); prise = { x: ev.clientX - x, y: ev.clientY - y }; ecart = 0; });
      sc.addEventListener('pointermove', function (ev) {
        if (!pts[ev.pointerId]) return; pts[ev.pointerId] = ev; var k = Object.keys(pts);
        if (k.length === 2) { var p = pts[k[0]], q = pts[k[1]], n = Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY); if (ecart) zoomer(n / ecart, (p.clientX + q.clientX) / 2, (p.clientY + q.clientY) / 2); ecart = n; }
        else if (z > 1 && prise) { x = ev.clientX - prise.x; y = ev.clientY - prise.y; maj(); }
      });
      ['pointerup', 'pointercancel'].forEach(function (t) { sc.addEventListener(t, function (ev) { delete pts[ev.pointerId]; ecart = 0; prise = null; }); });
    }
  };
  document.addEventListener('click', function (ev) { var b = ev.target.closest('[data-zoom]'); if (b) { ev.preventDefault(); ev.stopPropagation(); App.images.ouvrir(b.dataset.zoom); } }, true);
})();


/* ==========================================================================
 * 05_graphiques.js
 * ========================================================================== */
/** Graphiques SVG interactifs, sans bibliothèque externe. */
(function () {
  'use strict';
  var e = App.e, bulle = null;
  function montrer(ev, html) {
    if (!bulle) { bulle = App.el('<div class="bulle" role="tooltip"></div>'); document.body.appendChild(bulle); }
    bulle.innerHTML = html; bulle.style.display = 'block';
    var r = bulle.getBoundingClientRect(), x = Math.min(window.innerWidth - r.width - 8, Math.max(8, ev.clientX + 14)), y = ev.clientY - r.height - 12;
    bulle.style.left = x + 'px'; bulle.style.top = (y < 8 ? ev.clientY + 16 : y) + 'px';
  }
  function cacher() { if (bulle) bulle.style.display = 'none'; }
  App.cacherBulle = cacher;

  function graduations(max) {
    if (max <= 0) return [0, 1];
    var p = Math.pow(10, Math.floor(Math.log10(max))), pas = [0.2, 0.25, 0.5, 1, 2, 2.5].map(function (k) { return k * p; }).filter(function (k) { return max / k <= 5; })[0] || p, r = [], v = 0;
    while (v < max - 1e-9) { r.push(v); v += pas; } r.push(v); return r;
  }
  function court(v) { return v >= 1000000 ? App.f.n(Math.round(v / 1e5) / 10) + ' M' : v >= 10000 ? App.f.n(Math.round(v / 100) / 10) + ' k' : App.f.n(v); }

  /** Monte un graphique qui se redessine quand sa largeur change. */
  function monter(z, dessiner, bulles, clic) {
    var larg = 0, ro = new ResizeObserver(function () { var w = Math.round(z.clientWidth); if (w && w !== larg) { larg = w; z.innerHTML = dessiner(w); } });
    ro.observe(z);
    z.addEventListener('pointermove', function (ev) { var g = ev.target.closest('[data-g]'); if (g) montrer(ev, bulles(+g.dataset.g)); else cacher(); });
    z.addEventListener('pointerleave', cacher);
    if (clic) z.addEventListener('click', function (ev) { var g = ev.target.closest('[data-g]'); if (g) { cacher(); clic(+g.dataset.g); } });
    return z;
  }
  var legende = function (s) { return s.length < 2 ? '' : '<div class="legende">' + s.map(function (x) { return '<span><i style="background:' + x.c + '"></i>' + e(x.nom) + '</span>'; }).join('') + '</div>'; };
  var lignesBulle = function (titre, s, v, fm) { return '<strong>' + e(titre) + '</strong>' + s.map(function (x, i) { return '<span><i style="background:' + x.c + '"></i>' + e(x.nom) + '<b>' + fm(v[i]) + '</b></span>'; }).join(''); };

  /** Barres verticales. o : { donnees:[{l, v:[…], note}], series:[{nom,c}], empile, h, format, clic } */
  App.barres = function (o) {
    var bloc = App.el('<div class="graphe">' + legende(o.series) + '<div class="toile"></div></div>'), h = o.h || 230, fm = o.format || App.f.n0;
    if (!o.donnees.length) { bloc.innerHTML = App.vide('Pas de données', 'Aucune donnée pour ces critères.'); return bloc; }
    monter(App.$('.toile', bloc), function (w) {
      var g = 46, b = 26, t = 8, max = Math.max.apply(null, o.donnees.map(function (d) { return o.empile ? d.v.reduce(function (a, x) { return a + x; }, 0) : Math.max.apply(null, d.v); })), gr = graduations(max), top = gr[gr.length - 1];
      var y = function (v) { return t + (h - t - b) * (1 - v / top); }, pas = (w - g - 6) / o.donnees.length, lb = Math.min(46, pas * 0.68), n = o.empile ? 1 : o.series.length, saut = Math.ceil(46 / pas);
      return '<svg width="' + w + '" height="' + h + '" role="img" aria-label="' + e(o.titre || '') + '">' + gr.map(function (v) { return '<line class="grille" x1="' + g + '" x2="' + w + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text class="axe" x="' + (g - 7) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + court(v) + '</text>'; }).join('') +
        o.donnees.map(function (d, i) {
          var x = g + i * pas + (pas - lb) / 2, cum = 0;
          return '<g data-g="' + i + '"' + (o.clic ? ' class="clic"' : '') + '><rect class="zone" x="' + (g + i * pas) + '" y="' + t + '" width="' + pas + '" height="' + (h - t) + '"/>' + d.v.map(function (v, j) {
            var y0 = o.empile ? y(cum) : y(0), y1 = o.empile ? y(cum += v) : y(v), xx = o.empile ? x : x + j * lb / n;
            return v > 0 ? '<rect x="' + xx.toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + (lb / n - (n > 1 ? 1 : 0)).toFixed(1) + '" height="' + Math.max(1, y0 - y1).toFixed(1) + '" fill="' + o.series[j].c + '"/>' : '';
          }).join('') + (i % saut === 0 ? '<text class="axe" x="' + (g + i * pas + pas / 2) + '" y="' + (h - 8) + '" text-anchor="middle">' + e(d.l) + '</text>' : '') + '</g>';
        }).join('') + '</svg>';
    }, function (i) { var d = o.donnees[i]; return lignesBulle(d.titre || d.l, o.series, d.v, fm) + (d.note ? '<em>' + e(d.note) + '</em>' : ''); }, o.clic && function (i) { o.clic(o.donnees[i]); });
    return bloc;
  };

  /** Barres horizontales empilées. Même format ; le libellé est cliquable. */
  App.barresH = function (o) {
    var bloc = App.el('<div class="graphe">' + legende(o.series) + '<div class="toile"></div></div>'), fm = o.format || App.f.n0;
    if (!o.donnees.length) { bloc.innerHTML = App.vide(o.videTitre || 'Pas de données', o.videTexte || 'Aucune donnée pour ces critères.'); return bloc; }
    monter(App.$('.toile', bloc), function (w) {
      var hl = o.pas || 25, g = o.marge || 92, dr = 62, max = Math.max.apply(null, o.donnees.map(function (d) { return d.v.reduce(function (a, x) { return a + x; }, 0); })) || 1, h = o.donnees.length * hl + 4;
      return '<svg width="' + w + '" height="' + h + '" role="img" aria-label="' + e(o.titre || '') + '">' + o.donnees.map(function (d, i) {
        var x = g, tot = d.v.reduce(function (a, v) { return a + v; }, 0), y = i * hl + (hl - 17) / 2;
        return '<g data-g="' + i + '"' + (o.clic ? ' class="clic"' : '') + '><rect class="zone" x="0" y="' + (i * hl) + '" width="' + w + '" height="' + hl + '"/><text class="axe fort" x="0" y="' + (y + 13) + '">' + e(d.l.length > g / 7 ? d.l.slice(0, Math.floor(g / 7) - 1) + '…' : d.l) + '</text>' + d.v.map(function (v, j) { var l = (w - g - dr) * v / max, r = v > 0 ? '<rect x="' + x.toFixed(1) + '" y="' + y + '" width="' + Math.max(1, l).toFixed(1) + '" height="17" fill="' + o.series[j].c + '"/>' : ''; x += l; return r; }).join('') + '<text class="axe" x="' + (x + 7) + '" y="' + (y + 13) + '">' + (d.etiquette || fm(tot)) + '</text></g>';
      }).join('') + '</svg>';
    }, function (i) { var d = o.donnees[i]; return lignesBulle(d.titre || d.l, o.series, d.v, fm) + (d.note ? '<em>' + e(d.note) + '</em>' : ''); }, o.clic && function (i) { o.clic(o.donnees[i]); });
    return bloc;
  };

  /** Courbe en pourcentage. donnees : [{l, v (0-1 ou null), note}] */
  App.courbe = function (o) {
    var bloc = App.el('<div class="graphe"><div class="toile"></div></div>'), h = o.h || 230;
    if (!o.donnees.length) { bloc.innerHTML = App.vide('Pas de données', 'Aucune donnée pour ces critères.'); return bloc; }
    monter(App.$('.toile', bloc), function (w) {
      var g = 46, b = 26, t = 12, n = o.donnees.length, pas = (w - g - 12) / Math.max(1, n), y = function (v) { return t + (h - t - b) * (1 - v); }, x = function (i) { return g + pas * (i + 0.5); }, saut = Math.ceil(46 / pas), d = '', leve = true;
      o.donnees.forEach(function (p, i) { if (p.v === null) { leve = true; return; } d += (leve ? 'M' : 'L') + x(i).toFixed(1) + ' ' + y(p.v).toFixed(1); leve = false; });
      return '<svg width="' + w + '" height="' + h + '" role="img" aria-label="' + e(o.titre || '') + '">' + [0, 0.25, 0.5, 0.75, 1].map(function (v) { return '<line class="grille" x1="' + g + '" x2="' + w + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text class="axe" x="' + (g - 7) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + v * 100 + ' %</text>'; }).join('') + '<path class="trace" d="' + d + '" style="stroke:' + o.c + '"/>' +
        o.donnees.map(function (p, i) { return '<g data-g="' + i + '"' + (o.clic ? ' class="clic"' : '') + '><rect class="zone" x="' + (g + i * pas) + '" y="0" width="' + pas + '" height="' + h + '"/>' + (p.v === null ? '' : '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(p.v).toFixed(1) + '" r="4" fill="' + o.c + '"/>') + (i % saut === 0 ? '<text class="axe" x="' + x(i) + '" y="' + (h - 8) + '" text-anchor="middle">' + e(p.l) + '</text>' : '') + '</g>'; }).join('') + '</svg>';
    }, function (i) { var p = o.donnees[i]; return '<strong>' + e(p.titre || p.l) + '</strong><span><i style="background:' + o.c + '"></i>' + e(o.nom) + '<b>' + App.f.p(p.v) + '</b></span>' + (p.note ? '<em>' + e(p.note) + '</em>' : ''); }, o.clic && function (i) { o.clic(o.donnees[i]); });
    return bloc;
  };
})();


/* ==========================================================================
 * 06_exports.js
 * ========================================================================== */
/**
 * Impression, PDF et Excel à partir d'un même modèle de document :
 * { titre, sousTitre, fichier, paysage, blocs: [
 *    { t:'chiffres', items:[[libellé, valeur]] },
 *    { t:'fiche', titre, paires:[[libellé, valeur]], image },
 *    { t:'table', titre, col:[{ l, al }], lignes:[[…]], total:[…], excel:{ colonnes, lignes } } ] }
 */
(function () {
  'use strict';
  var e = App.e;

  function telecharger(blob, nom) {
    var a = document.createElement('a'), u = URL.createObjectURL(blob);
    a.href = u; a.download = nom; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 20000);
  }
  function nomFichier(n, ext) { return ('MMI ' + n).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\- ]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ' + App.etat.jour + '.' + ext; }

  /* ---------- Excel (.xlsx) écrit directement, sans bibliothèque ---------- */
  var tableCrc = null;
  function crc32(b) {
    if (!tableCrc) { tableCrc = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; tableCrc[n] = c >>> 0; } }
    var r = 0xFFFFFFFF; for (var i = 0; i < b.length; i++) r = tableCrc[(r ^ b[i]) & 255] ^ (r >>> 8);
    return (r ^ 0xFFFFFFFF) >>> 0;
  }
  function zip(fichiers) {
    var enc = new TextEncoder(), parts = [], central = [], pos = 0;
    var u16 = function (n) { return [n & 255, (n >> 8) & 255]; }, u32 = function (n) { return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; };
    fichiers.forEach(function (f) {
      var nom = enc.encode(f[0]), d = enc.encode(f[1]), c = crc32(d), h = [].concat(u16(20), u16(0x800), u16(0), u16(0), u16(0x5A21), u32(c), u32(d.length), u32(d.length), u16(nom.length), u16(0));
      parts.push(new Uint8Array([0x50, 0x4B, 3, 4].concat(h)), nom, d);
      central.push(new Uint8Array([0x50, 0x4B, 1, 2].concat(u16(20), h, u16(0), u16(0), u16(0), u32(0), u32(pos))), nom);
      pos += 30 + nom.length + d.length;
    });
    var t = central.reduce(function (s, x) { return s + x.length; }, 0);
    return new Blob(parts.concat(central, [new Uint8Array([0x50, 0x4B, 5, 6, 0, 0, 0, 0].concat(u16(fichiers.length), u16(fichiers.length), u32(t), u32(pos), u16(0)))]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  function lettre(n) { var s = ''; n++; while (n > 0) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); } return s; }
  function x(v) { return String(v).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''); }

  /** feuilles : [{ nom, colonnes:[titre], lignes:[[valeur]] }] */
  App.excel = function (nom, feuilles) {
    var noms = {}, f = feuilles.map(function (s) { var n = s.nom.replace(/[\\\/?*\[\]:]/g, ' ').slice(0, 28), k = n, i = 2; while (noms[k.toLowerCase()]) k = n + ' ' + i++; noms[k.toLowerCase()] = 1; return Object.assign({}, s, { nom: k }); });
    var cell = function (v, l, c, ft) {
      var r = lettre(c) + l;
      if (v === null || v === undefined || v === '') return '';
      if (typeof v === 'number' && isFinite(v)) return '<c r="' + r + '" s="' + (ft === 'p' ? 5 : ft === 'dt' ? 6 : Math.floor(v) === v ? 3 : 4) + '"><v>' + v + '</v></c>';
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return '<c r="' + r + '" s="2"><v>' + (Date.parse(v + 'T00:00:00Z') / 86400000 + 25569) + '</v></c>';
      return '<c r="' + r + '" t="inlineStr"><is><t xml:space="preserve">' + x(v) + '</t></is></c>';
    };
    var xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', ns = 'http://schemas.openxmlformats.org/';
    var fichiers = [
      ['[Content_Types].xml', xml + '<Types xmlns="' + ns + 'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + f.map(function (s, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join('') + '</Types>'],
      ['_rels/.rels', xml + '<Relationships xmlns="' + ns + 'package/2006/relationships"><Relationship Id="rId1" Type="' + ns + 'officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', xml + '<workbook xmlns="' + ns + 'spreadsheetml/2006/main" xmlns:r="' + ns + 'officeDocument/2006/relationships"><sheets>' + f.map(function (s, i) { return '<sheet name="' + x(s.nom) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') + '</sheets></workbook>'],
      ['xl/_rels/workbook.xml.rels', xml + '<Relationships xmlns="' + ns + 'package/2006/relationships">' + f.map(function (s, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="' + ns + 'officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('') + '<Relationship Id="rId' + (f.length + 1) + '" Type="' + ns + 'officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
      ['xl/styles.xml', xml + '<styleSheet xmlns="' + ns + 'spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="#,##0.000"/></numFmts><fonts count="2"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF14607C"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>']
    ];
    f.forEach(function (s, i) {
      var n = s.colonnes.length, larg = s.colonnes.map(function (t, c) { var m = t.length; s.lignes.slice(0, 200).forEach(function (l) { var v = l[c]; m = Math.max(m, Math.min(60, v === null || v === undefined ? 0 : String(v).length)); }); return Math.max(9, m + 2); });
      fichiers.push(['xl/worksheets/sheet' + (i + 1) + '.xml', xml + '<worksheet xmlns="' + ns + 'spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' + larg.map(function (w, c) { return '<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols><sheetData><row r="1" ht="22" customHeight="1">' + s.colonnes.map(function (t, c) { return '<c r="' + lettre(c) + '1" s="1" t="inlineStr"><is><t>' + x(t) + '</t></is></c>'; }).join('') + '</row>' + s.lignes.map(function (l, r) { return '<row r="' + (r + 2) + '">' + l.map(function (v, c) { return cell(v, r + 2, c, (s.formats || [])[c]); }).join('') + '</row>'; }).join('') + '</sheetData>' + (s.lignes.length ? '<autoFilter ref="A1:' + lettre(n - 1) + (s.lignes.length + 1) + '"/>' : '') + '</worksheet>']);
    });
    telecharger(zip(fichiers), nomFichier(nom, 'xlsx'));
  };
  function feuilleDe(nom, colonnes, lignes) {
    var c = colonnes.filter(function (k) { return k.v && !k.sansExport; });
    return { nom: nom, colonnes: c.map(function (k) { return k.t; }), formats: c.map(function (k) { return k.f; }), lignes: lignes.map(function (l) { return c.map(function (k) { return k.v(l); }); }) };
  }
  App.excelTable = function (nom, colonnes, lignes) { App.excel(nom, [feuilleDe(nom, colonnes, lignes)]); };
  App.excelDoc = function (doc) {
    App.excel(doc.fichier || doc.titre, doc.blocs.filter(function (b) { return b.t === 'table' || b.t === 'fiche'; }).map(function (b) {
      if (b.t === 'fiche') return { nom: b.titre, colonnes: ['Champ', 'Valeur'], lignes: b.paires.map(function (p) { return [p[0], p[2] !== undefined ? p[2] : p[1]]; }) };
      return b.excel ? feuilleDe(b.titre, b.excel.colonnes, b.excel.lignes) : { nom: b.titre, colonnes: b.col.map(function (c) { return c.l; }), lignes: b.lignes };
    }));
  };

  /* ---------- Impression ---------- */
  App.imprimer = function (doc) {
    var z = App.$('#impression');
    z.innerHTML = '<style>@page{size:A4 ' + (doc.paysage ? 'landscape' : 'portrait') + ';margin:12mm}</style><div class="imp-tete"><div>' + App.logo('imp-logo') + '</div><div><b>' + e(doc.titre) + '</b><span>' + e(doc.sousTitre || '') + '</span></div></div>' +
      doc.blocs.map(function (b) {
        if (b.t === 'chiffres') return '<div class="imp-chiffres">' + b.items.map(function (i) { return '<div><span>' + e(i[0]) + '</span><b>' + e(i[1]) + '</b></div>'; }).join('') + '</div>';
        if (b.t === 'fiche') return '<section><h2>' + e(b.titre) + '</h2><div class="imp-fiche">' + (b.image ? '<img src="' + b.image + '" alt="">' : '') + '<dl>' + b.paires.map(function (p) { return '<div><dt>' + e(p[0]) + '</dt><dd>' + e(p[1]) + '</dd></div>'; }).join('') + '</dl></div></section>';
        return '<section><h2>' + e(b.titre) + '</h2>' + (b.lignes.length ? '<table><thead><tr>' + b.col.map(function (c) { return '<th class="' + (c.al ? 'al-' + c.al : '') + '">' + e(c.l) + '</th>'; }).join('') + '</tr></thead><tbody>' + b.lignes.map(function (l) { return '<tr>' + l.map(function (v, i) { return '<td class="' + (b.col[i].al ? 'al-' + b.col[i].al : '') + '">' + e(v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody>' + (b.total ? '<tfoot><tr>' + b.total.map(function (v, i) { return '<td class="' + (b.col[i].al ? 'al-' + b.col[i].al : '') + '">' + e(v) + '</td>'; }).join('') + '</tr></tfoot>' : '') + '</table>' : '<p>Aucune ligne.</p>') + '</section>';
      }).join('') + '<p class="imp-pied">Édité le ' + App.f.d(App.etat.jour) + ' par ' + e(App.etat.utilisateur.nom) + '</p>';
    document.body.classList.add('impression');
    var fin = function () { document.body.classList.remove('impression'); z.innerHTML = ''; window.removeEventListener('afterprint', fin); };
    window.addEventListener('afterprint', fin);
    Promise.all(App.$$('img', z).map(function (i) { return i.decode ? i.decode().catch(function () { }) : null; })).then(function () { window.print(); });
  };

  /* ---------- PDF ---------- */
  var LIBS = [
    ['https://cdn.jsdelivr.net/npm/jspdf@3.0.1/dist/jspdf.umd.min.js', 'sha384-ytX5osgYad9GPnagB0k+CxKTir/bsE7AfpzvCnQ7owfeWuDd+2l2y0PSIqRK+z/2'],
    ['https://cdn.jsdelivr.net/npm/jspdf-autotable@5.0.2/dist/jspdf.plugin.autotable.min.js', 'sha384-voAWf+DQNBx+Eya8tGEw2DHSo8aPM0bTyJhi+ZbLLfV6HzrvPV/UqIvc3+ULj7bS']
  ];
  function chargerLibs() {
    if (window.jspdf && window.jspdf.jsPDF.API.autoTable) return Promise.resolve();
    return LIBS.reduce(function (p, l) {
      return p.then(function () { return new Promise(function (ok, ko) { var s = document.createElement('script'); s.src = l[0]; s.integrity = l[1]; s.crossOrigin = 'anonymous'; s.onload = ok; s.onerror = function () { ko(new Error('Le module PDF n\'a pas pu être chargé. Utilisez « Imprimer » puis « Enregistrer au format PDF ».')); }; document.head.appendChild(s); }); });
    }, Promise.resolve());
  }
  var propre = function (v) { return String(v === null || v === undefined ? '' : v).replace(/[\u202f\u00a0\u2009]/g, ' ').replace(/→/g, '->').replace(/≥/g, '>=').replace(/[‘’]/g, "'").replace(/…/g, '...'); };

  /** jsPDF ne lit pas le WebP : le logo est converti une fois en JPEG. */
  function logoPdf() {
    if (logoPdf.fait) return Promise.resolve(logoPdf.fait);
    var i = new Image(); i.src = App.LOGO;
    return i.decode().then(function () { var c = document.createElement('canvas'), x = c.getContext('2d'); c.width = i.naturalWidth; c.height = i.naturalHeight; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(i, 0, 0); return (logoPdf.fait = c.toDataURL('image/jpeg', 0.94)); });
  }

  App.pdf = function (doc) {
    App.notifier('Préparation du PDF…', 'info', 2000);
    return Promise.all([logoPdf(), chargerLibs()]).then(function (r) {
      var logo = r[0], P = new window.jspdf.jsPDF({ orientation: doc.paysage ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' }), L = P.internal.pageSize.getWidth(), H = P.internal.pageSize.getHeight(), m = 12, y = 33, acier = [20, 96, 124], encre = [24, 38, 46], gris = [100, 116, 124];
      var tete = function () {
        P.addImage(logo, 'JPEG', m, 4, 33.7, 18, 'logo');
        P.setTextColor(encre[0], encre[1], encre[2]).setFont('helvetica', 'bold').setFontSize(13).text(propre(doc.titre), L - m, 12, { align: 'right' }); P.setTextColor(gris[0], gris[1], gris[2]).setFont('helvetica', 'normal').setFontSize(8.5).text(propre(doc.sousTitre || '').slice(0, 95), L - m, 17.5, { align: 'right' });
        P.setDrawColor(21, 42, 53).setLineWidth(0.5).line(m, 24, L - m, 24).setLineWidth(0.2);
      };
      var place = function (h) { if (y + h > H - 14) { P.addPage(); tete(); y = 32; } };
      var titre = function (t) { place(16); P.setTextColor(acier[0], acier[1], acier[2]).setFont('helvetica', 'bold').setFontSize(10.5).text(propre(t), m, y); y += 2; P.setDrawColor(200, 210, 215).line(m, y, L - m, y); y += 3; };
      tete();
      doc.blocs.forEach(function (b) {
        if (b.t === 'chiffres') {
          var n = Math.min(b.items.length, doc.paysage ? 6 : 4), w = (L - 2 * m) / n;
          b.items.forEach(function (i, k) { if (k % n === 0) { if (k) y += 14; place(14); } var xx = m + (k % n) * w; P.setDrawColor(215, 223, 227).rect(xx, y - 4, w - 2, 12); P.setTextColor(gris[0], gris[1], gris[2]).setFont('helvetica', 'normal').setFontSize(7).text(propre(i[0]), xx + 2, y); P.setTextColor(encre[0], encre[1], encre[2]).setFont('helvetica', 'bold').setFontSize(10.5).text(propre(i[1]), xx + 2, y + 5.5); });
          y += 17;
        } else if (b.t === 'fiche') {
          titre(b.titre);
          var li = 0, y0 = y;
          if (b.image) { try { var pr = P.getImageProperties(b.image), r = Math.min(58 / pr.width, 44 / pr.height); place(46); y0 = y; P.addImage(b.image, pr.fileType, m, y, pr.width * r, pr.height * r); li = 62; } catch (x0) { li = 0; } }
          var cols = li ? 2 : 3, lw = (L - 2 * m - li) / cols;
          b.paires.forEach(function (p, k) { var c = k % cols; if (c === 0) { if (k) y += 9.5; place(10); } P.setTextColor(gris[0], gris[1], gris[2]).setFont('helvetica', 'normal').setFontSize(7).text(propre(p[0]), m + li + c * lw, y + 2); P.setTextColor(encre[0], encre[1], encre[2]).setFont('helvetica', 'bold').setFontSize(9).text(P.splitTextToSize(propre(p[1]), lw - 3)[0] || '', m + li + c * lw, y + 6); });
          y = Math.max(y + 13, b.image && li ? y0 + 48 : 0);
        } else {
          titre(b.titre);
          if (!b.lignes.length) { P.setTextColor(gris[0], gris[1], gris[2]).setFont('helvetica', 'normal').setFontSize(8.5).text('Aucune ligne.', m, y + 2); y += 9; return; }
          var st = {}; b.col.forEach(function (c, i) { st[i] = { halign: c.al === 'd' ? 'right' : c.al === 'c' ? 'center' : 'left' }; });
          P.autoTable({ startY: y, margin: { left: m, right: m, top: 29, bottom: 14 }, head: [b.col.map(function (c) { return propre(c.l); })], body: b.lignes.map(function (l) { return l.map(propre); }), foot: b.total ? [b.total.map(propre)] : undefined, showFoot: 'lastPage',
            styles: { fontSize: b.col.length > 10 ? 6.3 : 7.5, cellPadding: 1.4, textColor: encre, lineColor: [215, 223, 227], lineWidth: 0.1, overflow: 'linebreak' }, headStyles: { fillColor: acier, textColor: 255 }, footStyles: { fillColor: [225, 238, 243], textColor: encre }, alternateRowStyles: { fillColor: [247, 249, 250] }, columnStyles: st,
            didParseCell: function (d) { if (d.section !== 'body') d.cell.styles.halign = st[d.column.index] ? st[d.column.index].halign : 'left'; }, didDrawPage: function (d) { if (d.pageNumber > 1) tete(); } });
          y = P.lastAutoTable.finalY + 9;
        }
      });
      var np = P.getNumberOfPages();
      for (var i = 1; i <= np; i++) { P.setPage(i); P.setTextColor(gris[0], gris[1], gris[2]).setFont('helvetica', 'normal').setFontSize(7.5); P.text(propre('Édité le ' + App.f.d(App.etat.jour) + ' par ' + App.etat.utilisateur.nom), m, H - 7); P.text('Page ' + i + ' / ' + np, L - m, H - 7, { align: 'right' }); }
      telecharger(P.output('blob'), nomFichier(doc.fichier || doc.titre, 'pdf'));
    }).catch(App.erreur);
  };

  /** Boutons Imprimer / PDF / Excel branchés sur un document construit à la demande. */
  App.boutonsDoc = '<button type="button" class="b" data-doc="imprimer">' + App.ic('imprimer', 16) + 'Imprimer</button><button type="button" class="b" data-doc="pdf">' + App.ic('pdf', 16) + 'PDF</button><button type="button" class="b" data-doc="excel">' + App.ic('excel', 16) + 'Excel</button>';
  App.brancherDoc = function (racine, construire) {
    racine.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-doc]'); if (!b) return;
      Promise.resolve(construire()).then(function (d) { return b.dataset.doc === 'imprimer' ? App.imprimer(d) : b.dataset.doc === 'pdf' ? App.pdf(d) : App.excelDoc(d); }).catch(App.erreur);
    });
  };
})();


/* ==========================================================================
 * 07_formulaires.js
 * ========================================================================== */
/** Saisie des opérations : un formulaire généré depuis le schéma, avec contexte en direct. */
(function () {
  'use strict';
  var e = App.e, f = App.f, C = Calculs;

  /* ---------- Sélecteur avec recherche (articles, commandes, envois) ---------- */
  function selecteur(o) {
    var z = App.el('<div class="selecteur"><input type="search" autocomplete="off" role="combobox" aria-expanded="false" placeholder="' + e(o.invite) + '" ' + (o.id ? 'id="' + o.id + '"' : '') + '><ul class="choix" role="listbox" hidden></ul></div>');
    var inp = z.firstElementChild, ul = z.lastElementChild, val = '', idx = -1;
    function fixer(id, silencieux) {
      if (o.multiple) {                                             // sans recherche, la liste reste ouverte : on enchaîne les articles. Après une recherche ou un groupe, elle laisse voir les lignes ajoutées.
        if (id) { var suite = !inp.value.trim(); inp.value = ''; if (o.surChoix(id) !== false && suite) chercher(); else fermer(); }
        return;
      }
      val = id || ''; inp.value = id ? o.libelle(id) : ''; z.classList.toggle('choisi', !!id); fermer(); if (!silencieux) o.surChoix(val);
    }
    function fermer() { ul.hidden = true; inp.setAttribute('aria-expanded', 'false'); idx = -1; }
    function chercher() {
      var q = C.sansAccent(inp.value).split(' ').filter(Boolean), r = o.source(q).slice(0, 30);
      ul.innerHTML = r.length ? r.map(function (x) { return '<li role="option" data-id="' + e(x.id) + '">' + x.html + '</li>'; }).join('') : '<li class="rien">' + e(o.vide || 'Aucun résultat') + '</li>';
      ul.hidden = false; inp.setAttribute('aria-expanded', 'true'); idx = -1; App.images.activer(ul); if (o.multiple) ul.scrollIntoView({ block: 'nearest' });
    }
    inp.addEventListener('focus', function () { if (!val) chercher(); else inp.select(); });
    if (o.multiple) inp.addEventListener('click', function () { if (ul.hidden) chercher(); });
    inp.addEventListener('input', function () { if (val) { val = ''; z.classList.remove('choisi'); o.surChoix(''); } chercher(); });
    inp.addEventListener('keydown', function (ev) {
      var l = App.$$('li[data-id]', ul);
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); if (ul.hidden) chercher(); idx = Math.max(0, Math.min(l.length - 1, idx + (ev.key === 'ArrowDown' ? 1 : -1))); l.forEach(function (x, i) { x.classList.toggle('vise', i === idx); if (i === idx) x.scrollIntoView({ block: 'nearest' }); }); }
      else if (ev.key === 'Enter' && !ul.hidden) { ev.preventDefault(); if (l[idx < 0 ? 0 : idx]) fixer(l[idx < 0 ? 0 : idx].dataset.id); }
      else if (ev.key === 'Escape' && !ul.hidden) { ev.stopPropagation(); ev.preventDefault(); fermer(); }
    });
    ul.addEventListener('pointerdown', function (ev) { var l = ev.target.closest('li[data-id]'); if (l) { ev.preventDefault(); fixer(l.dataset.id); } });
    inp.addEventListener('blur', function () { setTimeout(function () { fermer(); if (!val) inp.value = ''; }, 150); });
    z.fixer = fixer; z.valeur = function () { return val; }; z.verrouiller = function () { inp.disabled = true; };
    return z;
  }
  App.selecteur = selecteur;

  function ligneArticle(a, droite) {
    return '<span class="choix-art">' + App.images.vignette(a) + '<span><b>' + e(a.article) + '</b><small>BCI ' + e(a.bci) + (a.of ? ' · OF ' + e(a.of) : ' · sans OF') + (a.client ? ' · ' + e(a.client) : '') + '</small></span><em>' + droite + '</em></span>';
  }
  App.ligneArticle = ligneArticle;
  function sourceArticles() {
    var M = App.etat.M, l = M.articles;
    l = l.slice().sort(function (a, b) { return (!!a.dateReelle - !!b.dateReelle) || (a.dateExigee || '9').localeCompare(b.dateExigee || '9'); });
    return function (q) {
      var r = []; for (var i = 0; i < l.length && r.length < 30; i++) { var a = l[i]; if (q.every(function (m) { return a.recherche.indexOf(m) >= 0; })) r.push({ id: a.cle, html: ligneArticle(a, 'Qte ' + f.n(a.qte)) }); }
      return r;
    };
  }
  var REFS = {
    TRT_ENVOIS: { liste: 'envois', texte: function (o) { return o.traitement + ' · ' + f.d(o.dateEnvoi) + ' · OF ' + (o.of || '—') + ' · ' + o.article; }, qte: 'qte' },
    SOUS_TRAITANCE: { liste: 'sousTraitance', texte: function (o) { return o.operation + ' · ' + o.sousTraitant + ' · OF ' + (o.of || '—') + ' · ' + o.article; }, qte: 'qte' },
    COMMANDES: { liste: 'commandes', texte: function (o) { return o.designation + ' · ' + o.fournisseur + ' · BCI ' + o.bci; }, qte: 'qteCommandee' }
  };
  function trouverRef(t, id) { return App.etat.M[REFS[t].liste].filter(function (o) { return o.id === id; })[0]; }

  /**
   * App.saisir(table, { ligne (modification), defauts, apres })
   * Un nouvel envoi ou une nouvelle réception de traitement passe par App.saisirLot.
   */
  App.saisir = function (table, o) {
    o = o || {};
    if (Schema.TABLES[table].parLigne && !o.ligne) return App.saisirLot(table, o);
    var T = Schema.TABLES[table], modif = !!o.ligne, val = Object.assign({}, o.defauts || {}, o.ligne || {}), id = modif ? o.ligne.id : App.uid(), sel = {}, M = App.etat.M;
    var champs = T.champs.filter(function (c) { return c.t !== 'copie' && c.t !== 'calcule'; });
    if (!modif) {
      champs.forEach(function (c) { if (c.t === 'date' && c.req && c.passe && !val[c.n]) val[c.n] = App.etat.jour; });
      if (table === 'COMMANDES') { val.type = val.type || 'Article'; val.unite = val.unite || 'pièce'; }
      if (table === 'TARIFS') val.dateEffet = val.dateEffet || App.etat.jour;
    }
    var listes = {};
    var html = champs.map(function (c) {
      var lab = e(c.l) + (c.req ? '' : ' <i>facultatif</i>'), at = 'name="' + c.n + '" id="ch-' + c.n + '"', v = val[c.n] === null || val[c.n] === undefined ? '' : val[c.n], ch;
      if (c.t === 'article' || c.t === 'ref') ch = '<div data-sel="' + c.n + '"></div>';
      else if (c.t === 'liste') ch = '<select ' + at + '><option value=""></option>' + c.valeurs.map(function (x) { return '<option' + (x === v ? ' selected' : '') + '>' + e(x) + '</option>'; }).join('') + '</select>';
      else if (c.t === 'long') ch = '<textarea ' + at + ' rows="2" maxlength="1000">' + e(v) + '</textarea>';
      else if (c.t === 'date') ch = '<input type="date" ' + at + ' value="' + e(v) + '"' + (c.passe ? ' max="' + App.etat.jour + '"' : '') + '>';
      else if (/entier|nombre|poids|tarif/.test(c.t)) ch = '<input type="text" inputmode="decimal" ' + at + ' value="' + e(String(v).replace('.', ',')) + '" autocomplete="off">';
      else { if (c.suggestions) listes[c.suggestions] = App.suggestions(c.suggestions); ch = '<input type="text" ' + at + ' value="' + e(v) + '" maxlength="250"' + (c.suggestions ? ' list="sg-' + c.suggestions + '"' : '') + ' autocomplete="off">'; }
      return '<div class="champ ' + (/article|ref|long/.test(c.t) ? 'large' : '') + '" data-champ="' + c.n + '"><label for="ch-' + c.n + '">' + lab + '</label>' + ch + (c.aide ? '<small class="aide">' + e(c.aide) + '</small>' : '') + '<small class="err" role="alert"></small></div>';
    }).join('') + Object.keys(listes).map(function (k) { return '<datalist id="sg-' + k + '">' + listes[k].map(function (x) { return '<option value="' + e(x) + '">'; }).join('') + '</datalist>'; }).join('');

    var d = App.fenetre({ titre: (modif ? 'Modifier : ' : '') + ({ COMMANDES: 'Ajouter une commande attendue', RECEPTIONS: 'Enregistrer une réception', SOUS_TRAITANCE: 'Envoyer en sous-traitance', ST_RETOURS: 'Enregistrer un retour de sous-traitance', TRT_ENVOIS: 'envoi au traitement', TRT_RECEPTIONS: 'réception après traitement', TARIFS: 'Tarif au kg', CLIENTS: 'Client' }[table]), classe: 'formulaire',
      corps: '<form id="f-op" novalidate><div class="contexte" hidden></div><div class="grille-form">' + html + '</div><p class="err-gen" role="alert" hidden></p></form>',
      pied: '<button type="button" class="b" data-fermer>Annuler</button><button type="submit" form="f-op" class="b b-p">' + (modif ? 'Enregistrer les modifications' : 'Enregistrer') + '</button>' });
    var form = App.$('form', d), ctx = App.$('.contexte', d);

    champs.filter(function (c) { return c.t === 'article' || c.t === 'ref'; }).forEach(function (c) {
      var ref = c.t === 'ref' && REFS[c.table];
      var s = selecteur(ref ? {
        id: 'ch-' + c.n, invite: 'Rechercher par OF, BCI, article…', vide: 'Aucune opération en attente de retour',
        libelle: function (i) { var r = trouverRef(c.table, i); return r ? ref.texte(r) : i; },
        source: function (q) { return App.etat.M[ref.liste].filter(function (r) { return !r.suivi.complet && q.every(function (m) { return C.sansAccent([ref.texte(r), r.bci, r.of].join(' ')).indexOf(m) >= 0; }); }).map(function (r) { return { id: r.id, html: '<span class="choix-art"><span><b>' + e(ref.texte(r)) + '</b><small>BCI ' + e(r.bci) + ' · ' + f.n(r[ref.qte]) + ' envoyés ou commandés</small></span><em>reste ' + f.n(r.suivi.qteRestante) + '</em></span>' }; }); },
        surChoix: function (v) { val[c.n] = v; actualiser(true); }
      } : {
        id: 'ch-' + c.n, invite: 'Rechercher par référence, OF ou BCI…', vide: 'Aucun article',
        libelle: function (k) { var a = M.parCle[k]; return a ? a.article : k; }, source: sourceArticles(),
        surChoix: function (v) {
          val[c.n] = v; var a = M.parCle[v];
          if (a && table === 'COMMANDES') { form.bci.value = a.bci; form.of.value = a.of; if (!form.designation.value) form.designation.value = a.article; }
          actualiser(true);
        }
      });
      App.$('[data-sel="' + c.n + '"]', d).appendChild(s); sel[c.n] = s;
      if (val[c.n]) s.fixer(val[c.n], true);
      if (modif && table !== 'COMMANDES' || o.fige === c.n) s.verrouiller();
    });

    function lireForm() { var v = {}; champs.forEach(function (c) { v[c.n] = sel[c.n] ? sel[c.n].valeur() : form.elements[c.n].value; }); return v; }

    /** Panneau de contexte : image, quantités restantes, coût calculé en direct. */
    function actualiser() {
      var v = lireForm(), a = v.cle ? M.parCle[v.cle] : null, info = [], p;
      if (v.envoiId && (p = trouverRef('TRT_ENVOIS', v.envoiId))) { a = M.parCle[p.cle]; info.push(['Envoyé', f.n(p.qte) + ' pièces · ' + f.kg(p.poids)], ['Reste à recevoir', f.n(p.suivi.qteRestante)]); }
      if (v.operationId && (p = trouverRef('SOUS_TRAITANCE', v.operationId))) { a = M.parCle[p.cle]; info.push(['Envoyé', f.n(p.qte)], ['Reste à recevoir', f.n(p.suivi.qteRestante)], ['Retour prévu', f.d(p.datePrevue)]); }
      if (v.commandeId && (p = trouverRef('COMMANDES', v.commandeId))) info.push(['Commande', e(p.designation)], ['Fournisseur', e(p.fournisseur)], ['Commandé', f.n(p.qteCommandee) + ' ' + e(p.unite)], ['Reste à recevoir', f.n(p.suivi.qteRestante) + ' ' + e(p.unite)]);
      if (a && (table === 'TRT_ENVOIS' || table === 'SOUS_TRAITANCE')) info.push(['Quantité demandée', f.n(a.qte)], ['Couleur / traitement', e(a.couleur || '—')], ['Date exigée', f.d(a.dateExigee)]);
      if (T.sens && a) {
        var q = C.nombre(v.qte), w = table === 'TRT_ENVOIS' ? a.poidsAvant : a.poidsApres;
        if (w !== null && q) info.push(['Poids théorique ' + (table === 'TRT_ENVOIS' ? 'avant' : 'après') + ' traitement', f.kg(q * w) + ' <i>(indicatif)</i>']);
        if (App.peut('couts')) {
          var tr = p ? p.traitement : v.traitement, st = p ? p.sousTraitant : v.sousTraitant, dt = v[T.date], tarif = tr && dt ? C.tarifApplicable(App.etat.ref.tarifs, tr, T.sens, st, dt) : null, kg = C.nombre(v.poids);
          if (tr) info.push(['Tarif au kg', tarif === null ? '<span class="tx-alerte">aucun tarif configuré</span>' : f.dt(tarif)], ['Coût de l\'opération', tarif === null || !kg ? '—' : '<b>' + f.dt(C.cout(kg, tarif)) + '</b>']);
        }
      }
      ctx.hidden = !a && !info.length;
      if (!ctx.hidden) { ctx.innerHTML = (a ? App.images.vignette(a, 'moyenne') : '') + '<div>' + (a ? '<b>' + e(a.article) + '</b><small>BCI ' + e(a.bci) + (a.of ? ' · OF ' + e(a.of) : '') + '</small>' : '') + App.paires(info) + '</div>'; App.images.activer(ctx); }
    }
    form.addEventListener('input', App.attendre(actualiser, 120));

    function montrerErreurs(er) { var premier = null; App.$$('[data-champ]', d).forEach(function (z) { var m = er[z.dataset.champ]; z.classList.toggle('invalide', !!m); App.$('.err', z).textContent = m || ''; if (m && !premier) premier = App.$('input,select,textarea', z); }); if (premier) premier.focus(); }
    function general(m) { var g = App.$('.err-gen', d); g.hidden = !m; g.textContent = m || ''; if (m) g.scrollIntoView({ block: 'nearest' }); }

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var v = lireForm(), r = Schema.valider(table, v, App.etat.jour); montrerErreurs(r.erreurs); general('');
      if (Object.keys(r.erreurs).length) return;
      var envoyer = function () {
        var b = App.$('[type=submit]', d); b.disabled = true; b.classList.add('attente'); d.dataset.occupe = '1';
        App.enregistrer('enregistrer', { table: table, id: id, version: modif ? o.ligne.version : undefined, valeurs: v }).then(function (rep) {
          delete d.dataset.occupe; d.fermer(); App.notifier(T.nom + (modif ? ' : modification enregistrée.' : ' : enregistrement effectué.'));
          if (rep.info) App.notifier(rep.info, 'info', 9000);
          if (o.apres) o.apres(rep);
        }, function (x) { delete d.dataset.occupe; b.disabled = false; b.classList.remove('attente'); if (x.details) montrerErreurs(x.details); general(x.message); });
      };
      var cmd = table === 'RECEPTIONS' && trouverRef('COMMANDES', v.commandeId);
      if (cmd && !modif && r.valeurs.qte > cmd.suivi.qteRestante + 1e-6) {
        App.confirmer({ titre: 'Quantité supérieure à la commande', texte: 'Il restait ' + f.n(cmd.suivi.qteRestante) + ' ' + cmd.unite + ' à recevoir, vous saisissez ' + f.n(r.valeurs.qte) + '. Enregistrer quand même cet excédent ?', oui: 'Enregistrer l\'excédent' }).then(function (ok) { if (ok) envoyer(); });
      } else envoyer();
    });
    actualiser();
    return d;
  };

  App.annulerOperation = function (table, l, resume) {
    App.confirmer({ titre: 'Annuler cette opération ?', texte: resume + ' — La ligne reste visible dans l\'historique, mais elle ne compte plus dans les calculs.', oui: 'Annuler l\'opération', danger: true, motif: true }).then(function (r) {
      if (!r) return;
      App.enregistrer('annuler', { table: table, id: l.id, version: l.version, motif: r.motif }).then(function (x) { App.notifier('Opération annulée.'); if (x.info) App.notifier(x.info, 'info', 9000); }, App.erreur);
    });
  };

  /** Colonne d'actions Modifier / Annuler pour une table d'opérations. */
  App.colActions = function (table, plus) {
    var m = Schema.TABLES[table].module;
    return { t: '', x: 'col-act', h: function (l) { return (plus ? plus(l) : '') + (App.peut(m, 'M') ? '<button type="button" class="b-ic" data-act="modifier" title="Modifier" aria-label="Modifier">' + App.ic('crayon', 16) + '</button>' : '') + (App.peut(m, 'S') ? '<button type="button" class="b-ic" data-act="annuler" title="Annuler l\'opération" aria-label="Annuler l\'opération">' + App.ic('supprimer', 16) + '</button>' : ''); } };
  };
  App.actionsStd = function (table, plus) {
    return Object.assign({ modifier: function (l) { App.saisir(table, { ligne: (App.etat.mvt.tables[table] || App.etat.ref[table === 'TARIFS' ? 'tarifs' : 'clients']).filter(function (x) { return x.id === l.id; })[0] }); },
      annuler: function (l) { App.annulerOperation(table, l, Schema.TABLES[table].nom + (l.article || l.designation ? ' : ' + (l.article || l.designation) : '')); } }, plus || {});
  };
})();


/* ==========================================================================
 * 07_saisie_groupee.js
 * ========================================================================== */
/**
 * Saisie groupée : plusieurs articles dans le même transport (zingage / galva).
 * Transporteur, chauffeur, immatriculation, N° de BL et dates sont saisis une fois.
 * Quantité et poids pesé restent propres à chaque article : le coût en dépend.
 */
(function () {
  'use strict';
  var e = App.e, f = App.f, C = Calculs, MAX = 60;

  App.saisirLot = function (table, o) {
    var T = Schema.TABLES[table], envoi = table === 'TRT_ENVOIS', cleRef = envoi ? 'cle' : 'envoiId', L = [], couts = App.peut('couts'), S = App.etat, pret = false;
    var communs = T.champs.filter(function (c) { return c.t !== 'copie' && c.t !== 'calcule' && T.parLigne.indexOf(c.n) < 0; }), listes = {};
    var champ = function (c) {
      var at = 'name="' + c.n + '" id="lc-' + c.n + '"', ch;
      if (c.t === 'date') ch = '<input type="date" ' + at + (c.passe ? ' max="' + S.jour + '"' : '') + ' value="' + (c.req && c.passe ? S.jour : '') + '">';
      else { if (c.suggestions) listes[c.suggestions] = App.suggestions(c.suggestions); ch = '<input type="text" ' + at + ' maxlength="' + (c.t === 'long' ? 1000 : 250) + '"' + (c.suggestions ? ' list="sg-' + c.suggestions + '"' : '') + ' autocomplete="off">'; }
      return '<div class="champ' + (c.t === 'long' && !envoi ? ' triple' : '') + '" data-champ="' + c.n + '"><label for="lc-' + c.n + '">' + e(c.l) + (c.req ? '' : ' <i>facultatif</i>') + '</label>' + ch + '<small class="err" role="alert"></small></div>';
    };
    var html = communs.map(champ).join('');
    var d = App.fenetre({ titre: envoi ? 'Enregistrer un envoi au traitement' : 'Enregistrer une réception après traitement', classe: 'formulaire large lot',
      corps: '<form id="f-lot" novalidate><fieldset><legend>Transport, commun à tous les articles</legend><div class="grille-form">' + html + '</div></fieldset>' +
        '<fieldset><legend>Articles ' + (envoi ? 'envoyés' : 'réceptionnés') + '</legend><div data-ajout></div><ul class="lot-lignes"></ul><p class="lot-vide">' + (envoi ? 'Recherchez une référence, un N° OF ou un BCI, puis ajoutez autant d\'articles que le camion en transporte.' : 'Choisissez les envois revenus dans ce camion. Une réception partielle est possible : modifiez la quantité.') + '</p></fieldset><p class="err-gen" role="alert" hidden></p>' +
        Object.keys(listes).map(function (k) { return '<datalist id="sg-' + k + '">' + listes[k].map(function (x) { return '<option value="' + e(x) + '">'; }).join('') + '</datalist>'; }).join('') + '</form>',
      pied: '<output class="lot-total"></output><button type="button" class="b" data-fermer>Annuler</button><button type="submit" form="f-lot" class="b b-p">Enregistrer</button>' });
    var form = App.$('form', d), ul = App.$('.lot-lignes', d), bt = App.$('[type=submit]', d);

    /* ---------- Sources ---------- */
    var articleDe = function (l) { return S.M.parCle[l.cle]; };
    var envoiDe = function (id) { return S.M.envois.filter(function (x) { return x.id === id; })[0]; };
    var pris = function () { var v = {}; L.forEach(function (l) { v[l.ref] = 1; }); return v; };
    var ordre = { A_ENVOYER: 0, A_COMPLETER: 0 }, rang = function (a) { return a.dateReelle ? 3 : ordre[a.statut] === 0 ? 0 : a.concerne ? 1 : 2; };
    var articles = envoi ? S.M.articles.slice().sort(function (a, b) { return rang(a) - rang(b) || (a.dateExigee || '9').localeCompare(b.dateExigee || '9'); }) : [];
    var libelleLot = function (x) { return 'Envoi du ' + f.d(x.dateEnvoi) + (x.numBL ? ' · BL ' + x.numBL : '') + (x.camion ? ' · ' + x.camion : '') + (x.sousTraitant ? ' · ' + x.sousTraitant : ''); };
    var groupe = function (id, t, n) { return { id: id, html: '<span class="choix-art choix-lot">' + App.ic('plus', 18) + '<span><b>' + e(t) + '</b><small>Ajouter les ' + n + ' articles en une fois</small></span></span>' }; };
    function enAttente() { var v = pris(); return S.M.envois.filter(function (x) { return !x.suivi.complet && !v[x.id]; }).sort(function (a, b) { return (b.cle === o.proposer) - (a.cle === o.proposer) || (a.dateEnvoi < b.dateEnvoi ? -1 : a.dateEnvoi > b.dateEnvoi ? 1 : 0); }); }
    function lots() { var g = {}; enAttente().forEach(function (x) { var k = libelleLot(x); (g[k] = g[k] || []).push(x); }); return g; }

    function source(q) {
      var v = pris(), r = [], tous = function (t) { return q.every(function (m) { return t.indexOf(m) >= 0; }); };
      if (envoi) {
        if (q.length === 1) Object.keys(S.M.ofs).forEach(function (of) { var l = C.sansAccent(of) === q[0] ? S.M.ofs[of].filter(function (a) { return !v[a.cle]; }) : []; if (l.length > 1 && l.length <= MAX) r.push(groupe('OF:' + of, 'OF ' + of, l.length)); });
        for (var i = 0; i < articles.length && r.length < 30; i++) { var a = articles[i]; if (!v[a.cle] && tous(a.recherche)) r.push({ id: a.cle, html: App.ligneArticle(a, a.qteAEnvoyer > 0 ? 'à envoyer ' + f.n(a.qteAEnvoyer) : 'Qte ' + f.n(a.qte)) }); }
        return r;
      }
      var g = lots(); Object.keys(g).forEach(function (k) { if (g[k].length > 1 && g[k].length <= MAX && tous(C.sansAccent(k))) r.push(groupe('LOT:' + k, k, g[k].length)); });
      enAttente().forEach(function (x) {
        var a = S.M.parCle[x.cle] || x;
        if (tous(C.sansAccent([a.recherche || '', x.article, x.bci, x.of, x.traitement, libelleLot(x)].join(' ')))) r.push({ id: x.id, html: '<span class="choix-art">' + App.images.vignette(a) + '<span><b>' + e(x.article) + '</b><small>BCI ' + e(x.bci) + (x.of ? ' · OF ' + e(x.of) : '') + ' · ' + e(x.traitement) + ' · ' + e(libelleLot(x)) + '</small></span><em>reste ' + f.n(x.suivi.qteRestante) + '</em></span>' });
      });
      return r;
    }
    function choisir(id) {
      var avant = L.length, lot = /^(OF|LOT):/.test(id);
      if (/^OF:/.test(id)) S.M.ofs[id.slice(3)].forEach(function (a) { ajouter(a.cle); });
      else if (/^LOT:/.test(id)) (lots()[id.slice(4)] || []).forEach(function (x) { ajouter(x.id); });
      else ajouter(id);
      totaux();
      if (!lot || !L[avant]) return true;
      var vide = App.$$('select,input', L[avant].li).filter(function (i) { return !i.value; })[0]; if (vide) vide.focus();   // groupe ajouté : on passe directement à la première case à remplir
      return false;
    }
    var sel = App.selecteur({ multiple: true, id: 'lot-ajout', invite: envoi ? 'Ajouter un article : référence, N° OF ou BCI…' : 'Ajouter un envoi en attente : OF, BCI, article, camion ou N° de BL…', vide: envoi ? 'Aucun article' : 'Aucun envoi en attente de retour', libelle: String, source: source, surChoix: choisir });
    App.$('[data-ajout]', d).appendChild(sel);

    /* ---------- Lignes ---------- */
    function ajouter(ref) {
      if (pris()[ref]) return;
      if (L.length >= MAX) { App.notifier('Maximum ' + MAX + ' articles par enregistrement.', 'alerte'); return; }
      var x = envoi ? null : envoiDe(ref), a = S.M.parCle[envoi ? ref : x.cle] || x, l = { id: App.uid(), ref: ref, cle: a.cle }, prec = L[L.length - 1], q, trt;
      if (envoi) {
        q = a.qteAEnvoyer > 0 ? a.qteAEnvoyer : a.qte > a.qteEnvoyee ? C.arrondi(a.qte - a.qteEnvoyee, 3) : '';
        trt = C.traitementSuggere(a.couleur) || (prec ? prec.li.querySelector('select').value : '');
      } else q = x.suivi.qteRestante;
      var ch = function (n, t, corps) { return '<label class="champ l-' + n + '" data-champ="' + n + '"><span>' + t + '</span>' + corps + '<small class="err" role="alert"></small></label>'; };
      l.li = App.el('<li class="' + (envoi ? 'avec-trt' : '') + '"><div class="lot-art">' + App.images.vignette(a) + '<div><b>' + e(a.article) + '</b><small>BCI ' + e(a.bci) + (a.of ? ' · OF ' + e(a.of) : ' · sans OF') + '</small><small>' +
        (envoi ? 'Demandé ' + f.n(a.qte) + (a.qteEnvoyee ? ' · déjà envoyé ' + f.n(a.qteEnvoyee) : '') + (a.couleur ? ' · ' + e(a.couleur) : '') : e(x.traitement) + ' · ' + e(libelleLot(x)) + ' · reste ' + f.n(x.suivi.qteRestante) + ' sur ' + f.n(x.qte)) + '</small></div></div>' +
        (envoi ? ch('traitement', 'Traitement', '<select data-n="traitement"><option value=""></option>' + Schema.TRAITEMENTS.map(function (t) { return '<option' + (t === trt ? ' selected' : '') + '>' + e(t) + '</option>'; }).join('') + '</select>') : '') +
        ch('qte', 'Quantité', '<input data-n="qte" type="text" inputmode="numeric" autocomplete="off" value="' + e(String(q).replace('.', ',')) + '">') +
        ch('poids', 'Poids pesé (kg)', '<input data-n="poids" type="text" inputmode="decimal" autocomplete="off">') +
        '<div class="lot-cout"></div><button type="button" class="b-ic" data-oter aria-label="Retirer ' + e(a.article) + '" title="Retirer">' + App.ic('croix', 16) + '</button><p class="err lot-err" role="alert"></p></li>');
      L.push(l); ul.appendChild(l.li); App.images.activer(l.li);
    }
    function lireCommun() { var v = {}; communs.forEach(function (c) { v[c.n] = form.elements[c.n].value; }); return v; }
    function lireLigne(l) { var v = {}; v[cleRef] = l.ref; App.$$('[data-n]', l.li).forEach(function (i) { v[i.dataset.n] = i.value; }); return v; }

    /** Poids théorique (indicatif), tarif et coût en direct, puis total du camion. */
    function totaux() {
      var com = lireCommun(), q = 0, kg = 0, cout = 0, manque = 0;
      L.forEach(function (l) {
        var v = lireLigne(l), a = articleDe(l), x = envoi ? null : envoiDe(l.ref), n = C.nombre(v.qte), p = C.nombre(v.poids), w = a ? (envoi ? a.poidsAvant : a.poidsApres) : null, t = [];
        q += n || 0; kg += p || 0;
        if (w !== null && n) t.push('<span>théorique ' + f.kg(n * w) + '</span>');
        if (couts) {
          var trt = x ? x.traitement : v.traitement, tarif = trt && com[T.date] ? C.tarifApplicable(S.ref.tarifs, trt, T.sens, x ? x.sousTraitant : com.sousTraitant, com[T.date]) : null, k = C.cout(p, tarif);
          if (tarif === null) { manque++; if (trt) t.push('<span class="tx-alerte">sans tarif</span>'); } else t.push(k === null ? '<span>' + f.dt(tarif) + ' / kg</span>' : '<b>' + f.dt(k) + '</b>');
          cout += k || 0;
        }
        App.$('.lot-cout', l.li).innerHTML = t.join('');
      });
      App.$('.lot-vide', d).hidden = !!L.length;
      App.$('.lot-total', d).innerHTML = L.length ? '<b>' + f.pl(L.length, 'article') + '</b> · ' + f.pl(C.arrondi(q, 3), 'pièce') + ' · ' + f.kg(C.arrondi(kg, 3)) + (couts && cout ? ' · <b>' + f.dt(C.arrondi(cout, 3)) + '</b>' + (manque ? ' <span class="tx-alerte">(incomplet)</span>' : '') : '') : '';
      bt.textContent = L.length > 1 ? 'Enregistrer les ' + L.length + ' articles' : 'Enregistrer';
    }
    ul.addEventListener('click', function (ev) { var b = ev.target.closest('[data-oter]'); if (!b) return; var li = b.closest('li'); L = L.filter(function (l) { return l.li !== li; }); li.remove(); totaux(); App.$('input', sel).focus({ preventScroll: true }); App.$('.choix', sel).hidden = true; });
    // Le traitement choisi sur une ligne complète les lignes encore sans traitement, jamais celles déjà renseignées.
    ul.addEventListener('change', function (ev) { if (ev.target.dataset.n === 'traitement' && ev.target.value) App.$$('select[data-n=traitement]', ul).forEach(function (s) { if (!s.value) { s.value = ev.target.value; s.dispatchEvent(new Event('input', { bubbles: true })); } }); });
    form.addEventListener('input', App.attendre(totaux, 120));
    form.addEventListener('input', function (ev) {                 // un message d'erreur disparaît dès que l'on corrige
      var c = ev.target.closest('[data-champ]'), li = ev.target.closest('li'); if (!c) return;
      c.classList.remove('invalide'); App.$('.err', c).textContent = '';
      if (li) { App.$('.lot-err', li).textContent = ''; if (!App.$('.invalide', li)) li.classList.remove('refuse'); }
      if (!App.$('.invalide,.refuse', form)) App.$('.err-gen', d).hidden = true;
    });
    // Entrée passe au champ suivant : la validation reste un geste volontaire.
    ul.addEventListener('keydown', function (ev) { if (ev.key !== 'Enter' || ev.target.tagName !== 'INPUT') return; ev.preventDefault(); var t = App.$$('input', ul), i = t.indexOf(ev.target); (t[i + 1] || bt).focus(); });

    /* ---------- Contrôle et enregistrement ---------- */
    function poser(z, er) { App.$$('[data-champ]', z).forEach(function (c) { var m = er[c.dataset.champ] || ''; c.classList.toggle('invalide', !!m); App.$('.err', c).textContent = m; }); }
    function montrer(com, lignes, texte) {
      poser(App.$('.grille-form', d), com);
      L.forEach(function (l) { var x = lignes[l.id] || {}; poser(l.li, x); App.$('.lot-err', l.li).textContent = x._ || x[cleRef] || ''; l.li.classList.toggle('refuse', Object.keys(x).length > 0); });
      var g = App.$('.err-gen', d); g.hidden = !texte; g.textContent = texte || '';
      var i = App.$('.invalide input,.invalide select', d), r = App.$('.refuse', d); if (i) i.focus(); else if (r) r.scrollIntoView({ block: 'center' }); else if (texte) g.scrollIntoView({ block: 'nearest' });
    }
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var com = lireCommun(), errC = {}, errL = {}, base = Schema.valider(table, com, S.jour).erreurs, n = 0;
      communs.forEach(function (c) { if (base[c.n]) errC[c.n] = base[c.n]; });
      var lignes = L.map(function (l) {
        var v = lireLigne(l), r = Schema.valider(table, Object.assign({}, v, com), S.jour), x = {};
        T.parLigne.forEach(function (k) { if (r.erreurs[k]) x[k] = r.erreurs[k]; });
        if (!Object.keys(x).length && !Object.keys(errC).length) { var m = C.controler(table, Object.assign({ id: l.id }, r.valeurs), S.M, S.mvt.tables); if (m) x._ = m; }
        if (Object.keys(x).length) { errL[l.id] = x; n++; }
        return { id: l.id, valeurs: v };
      });
      if (Object.keys(errC).length || n || !L.length) return montrer(errC, errL, !L.length ? 'Ajoutez au moins un article.' : n ? f.pl(n, 'article') + ' à corriger : voyez les messages en rouge.' : 'Complétez les informations du transport.');
      montrer({}, {}, ''); bt.disabled = true; bt.classList.add('attente'); d.dataset.occupe = '1';
      App.enregistrer('enregistrerLot', { table: table, commun: com, lignes: lignes }).then(function (rep) {
        delete d.dataset.occupe; pret = true; d.fermer(); App.notifier((envoi ? 'Envoi enregistré : ' : 'Réception enregistrée : ') + f.pl(lignes.length, 'article') + '.');
        if (o.apres) o.apres(rep);
      }, function (x) { delete d.dataset.occupe; bt.disabled = false; bt.classList.remove('attente'); montrer({}, x.details && x.details.lignes || {}, x.message); });
    });

    /* Une saisie de plusieurs articles ne se perd pas sur un appui malheureux. */
    function quitter() { App.confirmer({ titre: 'Abandonner cette saisie ?', texte: f.pl(L.length, 'article') + ' en cours de saisie ne seront pas enregistrés.', oui: 'Abandonner', non: 'Continuer la saisie', danger: true }).then(function (r) { if (r) { pret = true; d.fermer(); } }); }
    d.addEventListener('click', function (ev) { if (!pret && L.length > 1 && ev.target.closest('[data-fermer]')) { ev.stopPropagation(); if (!d.dataset.occupe) quitter(); } }, true);
    d.addEventListener('cancel', function (ev) { if (ev.target === d && !pret && L.length > 1) { ev.preventDefault(); if (!d.dataset.occupe) quitter(); } });

    var df = o.defauts || {}; [].concat(df[cleRef] || []).forEach(ajouter); totaux();
    if (L.length) App.$('[name=transporteur]', form).focus(); else { App.$('[name=' + communs[0].n + ']', form).focus(); }
    return d;
  };
})();


/* ==========================================================================
 * 08_communs.js
 * ========================================================================== */
/** Colonnes de tableau et blocs de document réutilisés par toutes les pages. */
(function () {
  'use strict';
  var e = App.e, f = App.f, C = Calculs;
  var FORMATS = { n: f.n, d: f.d, dh: f.dh, p: f.p, dt: f.dt, kg: f.kg, dp: f.n };
  var NUM = { n: 1, p: 1, dt: 1, kg: 1, dp: 1 };

  /** Colonne : titre, valeur brute, format ('n','d','p','dt','kg' ou ''), options. Sert à l'écran, au PDF et à Excel. */
  App.colonne = function (t, v, ft, o) {
    var c = Object.assign({ t: t, v: v, f: ft || '', al: NUM[ft] ? 'd' : undefined }, o || {});
    c.txt = c.txt || function (l) { var x = v(l); return FORMATS[ft] ? FORMATS[ft](x) : x === null || x === undefined || x === '' ? '—' : String(x); };
    c.h = c.h || function (l) { return e(c.txt(l)); };
    return c;
  };
  var K = App.colonne;

  App.lienArticle = function (a) { return a.cle && App.etat.M.parCle[a.cle] ? '<a href="' + App.urlArticle(App.etat.M.parCle[a.cle]) + '">' + e(a.article) + '</a>' : e(a.article || '—'); };
  App.renvoiOf = function (o) { var a = o.cle && App.etat.M.parCle[o.cle]; return a ? App.lienOf(a) : o.of ? '<a href="#/of/' + encodeURIComponent(o.of) + '">' + e(o.of) + '</a>' : '<span class="doux">—</span>'; };

  App.col = {
    image: { t: '', x: 'col-img', h: function (a) { return App.images.vignette(a.cle ? a : { cle: '' }); } },
    bci: K('BCI-Destination', function (a) { return a.bci; }, '', { x: 'col-code', h: function (a) { return App.lienBci(a.bci); } }),
    client: K('Client', function (a) { return a.client || (a.codeClient === undefined ? App.clientDe(a.bci) : ''); }),
    of: K('N° OF', function (a) { return a.of; }, '', { x: 'col-code', h: App.renvoiOf }),
    article: K('Article', function (a) { return a.article; }, '', { x: 'col-art', h: App.lienArticle }),
    qte: K('Qte', function (a) { return a.qte; }, 'n'),
    aEnvoyer: K('À envoyer', function (a) { return a.suivi ? a.qteAEnvoyer : null; }, 'n', { h: function (a) { return a.qteAEnvoyer > 0 ? '<b>' + f.n(a.qteAEnvoyer) + '</b>' : a.suivi ? '0' : '—'; } }),
    envoyee: K('Envoyé', function (a) { return a.suivi ? a.qteEnvoyee : null; }, 'n'),
    revenue: K('Reçu', function (a) { return a.suivi ? a.qteRecue : null; }, 'n'),
    chez: K('Chez l\'atelier', function (a) { return a.suivi ? a.qteChez : null; }, 'n', { h: function (a) { return a.qteChez > 0 ? '<b>' + f.n(a.qteChez) + '</b>' : a.suivi ? '0' : '—'; } }),
    couleur: K('Couleur / traitement', function (a) { return a.couleur; }, '', { x: 'col-moyen' }),
    exigee: K('Date exigée', function (a) { return a.dateExigee; }, 'd', { x: 'col-date' }),
    retourPrevu: K('Retour prévu', function (a) { return a.retourPrevu; }, 'd', { x: 'col-date' }),
    reelle: K("Date réelle d'export", function (a) { return a.dateReelle; }, 'd', { x: 'col-date' }),
    statut: K('Statut', function (a) { return C.STATUTS[a.statut].libelle; }, '', { h: App.badgeStatut }),
    retard: K('Retard (j)', function (a) { return a.joursRetard || null; }, 'n'),
    ligne: K('Ligne DONNE', function (a) { return a.ligne; }, 'n'),
    transporteur: K('Transporteur', function (o) { return o.transporteur; }),
    bl: K('N° BL', function (o) { return o.numBL; }),
    obs: K('Observations', function (o) { return o.observations; }, '', { x: 'col-moyen' }),
    attendu: function (t, ch) { return K(t, function (o) { return C.nombre(o[ch]); }, 'n'); },
    recu: K('Reçu', function (o) { return o.suivi.qteRecue; }, 'n'),
    aRecevoir: K('Reste à recevoir', function (o) { return o.suivi.qteRestante; }, 'n', { h: function (o) { return o.suivi.qteRestante > 0 ? '<b>' + f.n(o.suivi.qteRestante) + '</b>' : f.n(o.suivi.qteRestante); } }),
    etat: K('État', function (o) { return C.ETATS[o.suivi.etat].libelle; }, '', { h: function (o) { return App.badgeEtat(o.suivi); } })
  };

  App.colDate = function (t, ch) { return K(t, function (o) { return o[ch]; }, 'd', { x: 'col-date' }); };
  App.colTexte = function (t, ch, x) { return K(t, function (o) { return o[ch]; }, '', { x: x }); };

  /** Bloc de document à partir de colonnes : { t:'table' } pour l'impression, le PDF et Excel. */
  App.bloc = function (titre, colonnes, lignes, total) {
    var c = colonnes.filter(function (k) { return k.v; });
    return { t: 'table', titre: titre, col: c.map(function (k) { return { l: k.t, al: k.al }; }), lignes: lignes.map(function (l) { return c.map(function (k) { return k.txt(l); }); }), total: total, excel: { colonnes: c, lignes: lignes }, ecran: { colonnes: colonnes, lignes: lignes } };
  };

  /** Regroupe des articles et calcule les indicateurs de chaque groupe. */
  App.grouperArticles = function (articles, cle) {
    var g = {}, ordre = [];
    articles.forEach(function (a) { var k = cle(a); if (!g[k]) { g[k] = []; ordre.push(k); } g[k].push(a); });
    return ordre.map(function (k) { return Object.assign({ groupe: k, articles: g[k] }, C.indicateurs(g[k])); });
  };

  /** Journal unique des opérations de zingage et galva (envois + réceptions). */
  App.journalTraitement = function (envois, receptions) {
    return envois.map(function (o) { return Object.assign({}, o, { type: 'Envoi', table: 'TRT_ENVOIS', date: o.dateEnvoi }); })
      .concat(receptions.map(function (o) { return Object.assign({}, o, { type: 'Réception', table: 'TRT_RECEPTIONS', date: o.dateReception }); }))
      .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.creeLe || '') < (b.creeLe || '') ? 1 : -1; });
  };
  App.colsTraitement = function (o) {
    o = o || {};
    var l = [K("Type d'opération", function (x) { return x.type; }, '', { h: function (x) { return '<span class="badge t-' + (x.type === 'Envoi' ? 'info' : 'succes') + '">' + x.type + '</span>'; } }), App.colDate('Date', 'date'), App.colTexte('Traitement', 'traitement')];
    if (!o.sansArticle) l.push(App.col.bci, App.col.of, App.col.article);
    l.push(App.col.attendu('Quantité', 'qte'), K('Poids réel', function (x) { return C.nombre(x.poids); }, 'kg'));
    if (App.peut('couts')) l.push(K('Tarif / kg', function (x) { return C.nombre(x.tarifKg); }, 'dt', { h: function (x) { return C.nombre(x.tarifKg) === null ? '<span class="tx-alerte">non configuré</span>' : f.dt(x.tarifKg); } }), K('Coût', function (x) { return C.nombre(x.cout); }, 'dt', { h: function (x) { return C.nombre(x.cout) === null ? '—' : '<b>' + f.dt(x.cout) + '</b>'; } }));
    l.push(App.col.transporteur, App.colTexte('Chauffeur', 'chauffeur'), App.colTexte('Camion', 'camion'), App.col.bl, App.col.obs);
    return l;
  };
  /** Actions Modifier / Annuler quand chaque ligne porte sa propre table. */
  App.actionsJournal = {
    modifier: function (l) { App.saisir(l.table, { ligne: App.etat.mvt.tables[l.table].filter(function (x) { return x.id === l.id; })[0] }); },
    annuler: function (l) { App.annulerOperation(l.table, l, l.type + ' ' + l.traitement + ' du ' + f.d(l.date) + ' : ' + l.article); }
  };

  /** Affiche un tableau titré dans une page. */
  App.section = function (titre, contenu, actions) {
    var s = App.el('<section class="section"><header><h2>' + e(titre) + '</h2><div class="actions">' + (actions || '') + '</div></header></section>');
    if (typeof contenu === 'string') s.insertAdjacentHTML('beforeend', contenu); else if (contenu) s.appendChild(contenu);
    return s;
  };
  App.bandeau = function (l) { l = l.filter(Boolean); return '<div class="bande n' + l.length + '">' + l.map(App.kpi).join('') + '</div>'; };
  App.reglet = function (v) {
    var pc = v === null ? 0 : Math.max(0, Math.min(100, v * 100));
    return '<div class="reglet" role="img" aria-label="Avancement : ' + f.p(v) + '"><div class="reglet-barre"><i style="width:' + pc.toFixed(2) + '%"></i></div><div class="reglet-grad"></div><div class="reglet-num"><span>0</span><span>25</span><span>50</span><span>75</span><span>100 %</span></div></div>';
  };

  /** Fenêtre d'historique d'un article, d'un OF ou d'une opération. */
  App.colsHistorique = [K('Date', function (l) { return l.date; }, 'dh', { x: 'col-date' }), App.colTexte('Utilisateur', 'utilisateur'), App.colTexte('Action', 'action'), App.colTexte('Objet', 'objet'),
    K('BCI', function (l) { return l.bci; }, '', { x: 'col-code', h: function (l) { return App.lienBci(l.bci); } }), K('OF', function (l) { return l.of; }, '', { x: 'col-code' }), K('Résumé', function (l) { return l.resume; }, '', { x: 'col-large' }),
    { t: '', x: 'col-act', h: function (l) { return l.detail ? '<button type="button" class="b b-s" data-act="detail">Détail</button>' : ''; } }];
  var NOMS = null;
  App.detailHistorique = function (l) {
    if (!NOMS) { NOMS = {}; Object.keys(Schema.TABLES).forEach(function (t) { Schema.TABLES[t].champs.forEach(function (c) { NOMS[c.n] = NOMS[c.n] || c.l; }); }); }
    var d; try { d = JSON.parse(l.detail); } catch (x) { d = null; }
    var montre = function (v) { return /^\d{4}-\d\d-\d\d$/.test(v) ? f.d(v) : v === undefined || v === '' || v === null ? '—' : v; };
    App.fenetre({ titre: l.action + ' : ' + l.objet, corps: App.paires([['Date', f.dh(l.date)], ['Utilisateur', e(l.utilisateur)]]) + '<p>' + e(l.resume) + '</p>' +
      (d && d.avant ? '<table class="simple"><thead><tr><th>Champ</th><th>Avant</th><th>Après</th></tr></thead><tbody>' + Object.keys(Object.assign({}, d.avant, d.apres)).map(function (k) { return '<tr><td>' + e(NOMS[k] || k) + '</td><td>' + e(montre(d.avant[k])) + '</td><td><b>' + e(montre(d.apres[k])) + '</b></td></tr>'; }).join('') + '</tbody></table>' : '<pre>' + e(l.detail) + '</pre>'), pied: '<button type="button" class="b" data-fermer>Fermer</button>' });
  };
  App.voirHistorique = function (filtre, titre) {
    var d = App.fenetre({ titre: titre, classe: 'large', corps: '<p class="doux">Chargement…</p>', pied: '<button type="button" class="b" data-fermer>Fermer</button>' });
    App.api('historique', Object.assign({ max: 300 }, filtre)).then(function (r) {
      var z = App.$('.corps', d); if (!z) return; z.innerHTML = '';
      z.appendChild(App.table({ nom: titre, colonnes: App.colsHistorique, lignes: r.lignes, parPage: 25, unite: 'événement', actions: { detail: App.detailHistorique }, vide: App.vide('Aucun événement', "Aucune opération n'a encore été enregistrée ici dans l'application.") }));
    }).catch(function (x) { d.fermer(); App.erreur(x); });
  };
})();


/* ==========================================================================
 * 10_page_tableau.js
 * ========================================================================== */
/** Tableau de bord : zingage et galva. */
(function () {
  'use strict';
  var e = App.e, f = App.f, C = Calculs;
  var COUL = { acier: '#14607C', clair: '#7FB3C6', danger: '#B3261E', alerte: '#D08A2E' };

  function carte(titre, note, contenu, classe) {
    var s = App.el('<section class="carte ' + (classe || '') + '"><header><h2>' + e(titre) + '</h2>' + (note ? '<p>' + note + '</p>' : '') + '</header></section>');
    s.appendChild(contenu); return s;
  }
  function priorite(a, droite, sous) { return '<li>' + App.images.vignette(a) + '<div><a href="' + App.urlArticle(a) + '">' + e(a.article) + '</a><small>BCI ' + e(a.bci) + (a.of ? ' · OF ' + e(a.of) : '') + ' · ' + sous + '</small></div><div class="dr">' + droite + '</div></li>'; }

  App.pages.tableau = {
    titre: 'Tableau de bord', module: 'tableau', ic: 'tableau',
    rendre: function (z) {
      var S = App.etat, couts = App.peut('couts');
      z.innerHTML = App.entete({ titre: 'Tableau de bord', sous: 'Zingage et galva, situation au ' + f.d(S.jour), actions: App.bouton('traitement', 'A', 'Enregistrer un envoi', 'data-op="envoi"') + App.bouton('traitement', 'A', 'Enregistrer une réception', 'data-op="reception"', 'b-p') });
      z.addEventListener('click', function (ev) { var b = ev.target.closest('[data-op]'); if (b) App.saisir(b.dataset.op === 'envoi' ? 'TRT_ENVOIS' : 'TRT_RECEPTIONS'); });
      var bar = App.barreFiltres({ dates: 'Opérations', surChangement: maj }), res = App.el('<div class="pile"></div>');
      z.appendChild(bar); z.appendChild(res); maj();

      function aller(plus) { Object.assign(App.filtres, { du: '', au: '', texte: '' }, plus); App.aller('#/articles'); }

      function maj() {
        // La période porte sur les opérations ; les quantités en attente sont toujours celles d'aujourd'hui.
        var F = bar.f(), A = App.filtrer(S.M.articles, { bci: F.bci, client: F.client, statut: F.statut }), I = C.indicateurs(A);
        var dans = function (ch) { return function (o) { return (!F.du || o[ch] >= F.du) && (!F.au || o[ch] <= F.au); }; }, tout = function (k) { return [].concat.apply([], A.map(function (a) { return a[k]; })); };
        var E = tout('envois').filter(dans('dateEnvoi')), R = tout('receptionsTrt').filter(dans('dateReception')), t = C.resumeTraitement(E, R), manque = t.envoisSansTarif + t.receptionsSansTarif;
        res.innerHTML = '';
        if (!A.length) { res.innerHTML = App.vide('Aucun article', 'Aucun article ne correspond à ces filtres.'); return; }

        var b = App.el(App.bandeau([
          { l: 'À envoyer', v: f.n0(I.nbAEnvoyer), s: f.n0(I.qteAEnvoyer) + ' pièces', lien: '#A_ENVOYER' },
          { l: 'Chez l\'atelier', v: f.n0(I.nbChez), s: f.n0(I.qteChez) + ' pièces en attente de retour', lien: '#CHEZ' },
          { l: 'Retours en retard', v: f.n0(I.nbRetard), s: 'date prévue dépassée', ton: I.nbRetard ? 'danger' : '', lien: '#RETOUR_RETARD' },
          { l: 'Articles traités', v: f.n0(I.nbTraites), s: 'tout est envoyé et revenu', ton: 'succes', lien: '#TRAITE' }
        ]));
        b.addEventListener('click', function (ev) { var a = ev.target.closest('a[href^="#"]'); if (a) { ev.preventDefault(); aller({ statut: a.getAttribute('href').slice(1) }); } });
        res.appendChild(b);
        var taux = t.qteEnvoyee ? t.qteRecue / t.qteEnvoyee : null;
        res.appendChild(App.el('<section class="avancement"><div class="av-taux"><span>Pièces revenues du traitement</span><strong>' + f.p(taux) + '</strong></div><div class="av-corps">' + App.reglet(taux) +
          '<dl><div><dt>Pièces envoyées</dt><dd>' + f.n0(t.qteEnvoyee) + '</dd></div><div><dt>Pièces reçues</dt><dd>' + f.n0(t.qteRecue) + '</dd></div><div><dt>Poids envoyé</dt><dd>' + f.kg(t.poidsEnvoye) + '</dd></div><div><dt>Poids reçu</dt><dd>' + f.kg(t.poidsRecu) + '</dd></div>' +
          (couts ? '<div class="' + (manque ? 'reste' : '') + '"><dt>Coût total' + (manque ? ' (incomplet)' : '') + '</dt><dd>' + f.dt(t.coutTotal) + '</dd></div>' : '') + '</dl></div></section>'));
        if (couts && manque) res.appendChild(App.el('<p class="note t-alerte">' + App.ic('alertes', 16) + '<span>' + f.pl(manque, 'opération') + ' sans tarif au kg : le coût total est incomplet. <a href="#/traitement">Configurer les tarifs</a></span></p>'));

        var g = App.el('<div class="grille-cartes"></div>'); res.appendChild(g);

        // À envoyer : les dates exigées les plus proches d'abord
        var pr = A.filter(function (a) { return a.qteAEnvoyer > 0; }).sort(function (x, y) { return (x.dateExigee || '9').localeCompare(y.dateExigee || '9'); });
        g.appendChild(carte('À envoyer au traitement', pr.length > 7 ? 'Les 7 premiers sur ' + f.n0(pr.length) + ', par date exigée' : 'Par date exigée', pr.length ? App.el('<ul class="priorites">' + pr.slice(0, 7).map(function (a) {
          return priorite(a, App.badgeStatut(a) + '<small>exigé le ' + f.d(a.dateExigee) + '</small>', f.n(a.qteAEnvoyer) + ' à envoyer' + (a.traitementPrevu ? ' · ' + e(a.traitementPrevu) : ''));
        }).join('') + '</ul>') : App.el(App.vide('Rien à envoyer', 'Aucun article à zinguer ou à galvaniser n\'est en attente d\'envoi.')), 'c-7'));

        // En attente de retour, par atelier
        var ouverts = tout('envois').filter(function (o) { return !o.suivi.complet; }), at = {};
        ouverts.forEach(function (o) { var k = o.sousTraitant || '(atelier non précisé)', x = at[k] = at[k] || { l: k, v: [0, 0], n: 0 }; x.v[o.suivi.etat === 'EN_RETARD' ? 1 : 0] += o.suivi.qteRestante; x.n++; });
        g.appendChild(carte('Pièces chez les ateliers', 'Quantité à récupérer, par atelier', App.barresH({ titre: 'Pièces chez les ateliers', marge: 136, pas: 31, donnees: Object.keys(at).map(function (k) { return at[k]; }).sort(function (x, y) { return y.v[0] + y.v[1] - x.v[0] - x.v[1]; }).slice(0, 10).map(function (x) { x.note = f.pl(x.n, 'envoi') + ' en attente'; return x; }), series: [{ nom: 'Dans les délais', c: COUL.acier }, { nom: 'En retard', c: COUL.danger }], videTitre: 'Aucune pièce à récupérer', videTexte: 'Tous les envois sont revenus.', clic: function () { App.vues.traitement = { vue: 'attente' }; App.aller('#/traitement'); } }), 'c-5'));

        // Poids par mois
        var parM = {}; E.forEach(function (o) { var m = parM[o.dateEnvoi.slice(0, 7)] = parM[o.dateEnvoi.slice(0, 7)] || { e: [], r: [] }; m.e.push(o); }); R.forEach(function (o) { var m = parM[o.dateReception.slice(0, 7)] = parM[o.dateReception.slice(0, 7)] || { e: [], r: [] }; m.r.push(o); });
        var ms = Object.keys(parM).sort(), mois = [];
        for (var k = ms[ms.length - 1], n = 0; k && k >= ms[0] && n < 12; n++) { mois.unshift(Object.assign({ m: k }, C.resumeTraitement((parM[k] || {}).e || [], (parM[k] || {}).r || []))); k = C.ajouterJours(k + '-01', -1).slice(0, 7); }   // mois sans opération compris
        g.appendChild(carte('Poids envoyé et reçu par mois', 'En kilogrammes pesés', App.barres({ titre: 'Poids par mois', format: f.kg, donnees: mois.map(function (r) { return { l: f.mois(r.m), titre: f.moisLong(r.m), v: [r.poidsEnvoye, r.poidsRecu], note: f.n0(r.qteEnvoyee) + ' pièces envoyées, ' + f.n0(r.qteRecue) + ' reçues' }; }), series: [{ nom: 'Envoyé', c: COUL.acier }, { nom: 'Reçu', c: COUL.clair }] }), 'c-7'));

        if (couts) g.appendChild(carte('Coût par mois', 'Envois et réceptions, en dinars', App.barres({ titre: 'Coût par mois', empile: true, format: f.dt, donnees: mois.filter(function (r) { return r.coutTotal > 0; }).map(function (r) { return { l: f.mois(r.m), titre: f.moisLong(r.m), v: [r.coutEnvois, r.coutReceptions], note: 'Total : ' + f.dt(r.coutTotal) }; }), series: [{ nom: 'Envois', c: COUL.acier }, { nom: 'Réceptions', c: COUL.clair }] }), 'c-5'));

        // Affaires en cours de traitement
        var top = App.grouperArticles(A, function (a) { return C.sansAccent(a.bci); }).filter(function (x) { return x.qteAEnvoyer + x.qteChez > 0; }).sort(function (x, y) { return y.qteAEnvoyer + y.qteChez - x.qteAEnvoyer - x.qteChez; }).slice(0, 9);
        g.appendChild(carte('Affaires en cours de traitement', 'Pièces à envoyer et pièces à récupérer. Cliquez pour ouvrir l\'affaire', App.barresH({ titre: 'Affaires en cours de traitement', donnees: top.map(function (x) { return { l: x.articles[0].bci || '(sans BCI)', titre: 'BCI ' + x.articles[0].bci + (x.articles[0].client ? ' · ' + x.articles[0].client : ''), v: [x.qteAEnvoyer, x.qteChez], cle: x.groupe }; }), series: [{ nom: 'À envoyer', c: COUL.alerte }, { nom: 'Chez l\'atelier', c: COUL.acier }], videTitre: 'Aucune affaire en cours', videTexte: 'Rien à envoyer ni à récupérer pour ces critères.', clic: function (d) { App.aller('#/affaire/' + encodeURIComponent(d.cle)); } }), couts ? 'c-7' : 'c-5'));

        // Retours en retard
        var tard = ouverts.filter(function (o) { return o.suivi.etat === 'EN_RETARD'; }).sort(function (x, y) { return y.suivi.joursRetard - x.suivi.joursRetard; });
        g.appendChild(carte('Retours en retard', tard.length ? 'Les plus anciens d\'abord' : '', tard.length ? App.el('<ul class="priorites">' + tard.slice(0, 6).map(function (o) {
          return priorite(S.M.parCle[o.cle] || o, App.badgeEtat(o.suivi) + '<small>prévu le ' + f.d(o.datePrevue) + '</small>', 'reste ' + f.n(o.suivi.qteRestante) + (o.sousTraitant ? ' · ' + e(o.sousTraitant) : ''));
        }).join('') + '</ul>') : App.el(App.vide('Aucun retard', 'Aucun envoi n\'a dépassé sa date prévue de retour.')), couts ? 'c-5' : 'c-7'));
        App.images.activer(res);
      }
    }
  };
})();


/* ==========================================================================
 * 11_pages_affaires.js
 * ========================================================================== */
/** Affaires BCI, liste des articles, fiche affaire, fiche OF / article. */
(function () {
  'use strict';
  var e = App.e, f = App.f, C = Calculs, K = App.colonne, col = App.col;

  App.badgeAffaire = function (a) { return App.badge(C.STATUTS_AFFAIRE[a.statut], a.statut === 'RETOUR_RETARD' ? a.joursRetard + ' j' : ''); };
  var nb = function (t, ch) { return K(t, function (a) { return a.nbSuivis ? a[ch] : null; }, 'n', { h: function (a) { return !a.nbSuivis ? '—' : a[ch] > 0 && (ch === 'qteAEnvoyer' || ch === 'qteChez') ? '<b>' + f.n(a[ch]) + '</b>' : f.n(a[ch]); } }); };
  App.colsAffaires = [
    col.bci, K('Client', function (a) { return a.client; }), K('OF', function (a) { return a.nbOF; }, 'n'), K('Articles', function (a) { return a.nbArticles; }, 'n'), nb('À envoyer', 'qteAEnvoyer'), nb('Envoyé', 'qteEnvoyee'), nb('Reçu', 'qteRecue'), nb('Chez l\'atelier', 'qteChez'),
    K('Traité', function (a) { return a.taux; }, 'p', { al: undefined, x: 'col-jauge', h: function (a) { return a.nbSuivis ? App.jauge(a.taux) : '—'; } }),
    K('Prochaine date exigée', function (a) { return a.prochaineDate; }, 'd', { x: 'col-date' }), K('Retour prévu', function (a) { return a.retourPrevu; }, 'd', { x: 'col-date' }),
    K('Statut', function (a) { return C.STATUTS_AFFAIRE[a.statut].libelle; }, '', { h: App.badgeAffaire })
  ];

  /* ---------- Liste des affaires ---------- */
  App.pages.affaires = {
    titre: 'Affaires BCI', module: 'affaires', ic: 'affaires',
    rendre: function (z, args, V) {
      z.innerHTML = App.entete({ titre: 'Affaires BCI', sous: 'Avancement du zingage et de la galva pour chaque affaire.' });
      var bar = App.barreFiltres({ sans: ['statut'], surChangement: maj }), res = App.el('<div class="pile"></div>');
      z.appendChild(bar); z.appendChild(res); maj();
      function maj() {
        var vus = {}; App.filtrer(App.etat.M.articles, bar.f()).forEach(function (a) { vus[C.sansAccent(a.bci) || '(sans bci)'] = 1; });
        var T = App.etat.M.affaires.filter(function (a) { return vus[a.cle]; }), de = { SUIVIES: function (a) { return a.nbSuivis > 0; }, CONCERNEES: function (a) { return a.articles.some(function (x) { return x.concerne; }); }, TOUTES: function () { return true; } };
        var liste = function (k) { return T.filter(de[k] || function (a) { return a.statut === k; }); };
        V.vue = V.vue || (liste('SUIVIES').length ? 'SUIVIES' : 'CONCERNEES');
        res.innerHTML = '';
        res.appendChild(App.segments([['SUIVIES', 'Suivies'], ['A_ENVOYER', 'À envoyer'], ['EN_TRAITEMENT', 'En traitement'], ['RETOUR_RETARD', 'Retour en retard'], ['TRAITE', 'Traitées'], ['CONCERNEES', 'Toutes les affaires zingage / galva'], ['TOUTES', 'Toutes les affaires']].map(function (x) { return { id: x[0], t: x[1], n: liste(x[0]).length }; }), V.vue, function (id) { V.vue = id; maj(); }));
        res.appendChild(App.table({ nom: 'Affaires BCI', memo: 'affaires' + V.vue, colonnes: App.colsAffaires, lignes: liste(V.vue), tri: de[V.vue] && V.vue !== 'SUIVIES' || V.vue === 'TRAITE' ? { i: 0, sens: -1 } : { t: 'Prochaine date exigée', sens: 1 }, export: 'Affaires BCI', unite: 'affaire', clic: function (a) { App.aller('#/affaire/' + encodeURIComponent(a.cle)); } }));
      }
    }
  };

  App.colsArticles = function (o) {
    o = o || {};
    var l = [col.image]; if (!o.sansBci) l.push(col.bci); if (o.client) l.push(col.client);
    l.push(col.of, col.article, col.exigee, col.statut, col.qte, col.aEnvoyer, col.envoyee, col.revenue, col.chez, col.couleur, col.retourPrevu);
    if (o.envoyer && App.peut('traitement', 'A')) l.push({ t: '', x: 'col-act', h: function (a) { return a.qteChez > 0 ? '<button type="button" class="b b-s" data-act="recevoir">Réceptionner</button>' : a.qteAEnvoyer > 0 ? '<button type="button" class="b b-s" data-act="envoyer">Envoyer</button>' : ''; } });
    return l;
  };
  App.actionsArticle = {
    envoyer: function (a) { App.saisir('TRT_ENVOIS', { defauts: { cle: a.cle } }); },
    recevoir: function (a) { var l = a.envois.filter(function (x) { return !x.suivi.complet; }); App.saisir('TRT_RECEPTIONS', { proposer: a.cle, defauts: l.length === 1 ? { envoiId: l[0].id } : {} }); }
  };

  /* ---------- Tous les articles ---------- */
  App.pages.articles = {
    titre: 'Articles', module: 'affaires', ic: 'articles',
    rendre: function (z, args, V) {
      z.innerHTML = App.entete({ titre: 'Articles', sous: 'Lignes de la feuille DONNE. « Zingage / Galva » : articles dont la colonne Couleur demande un zingage ou une galva, ou déjà envoyés au traitement.' });
      var bar = App.barreFiltres({ texte: 'Référence, OF, couleur…', surChangement: maj }), res = App.el('<div class="pile"></div>');
      z.appendChild(bar); z.appendChild(res); maj();
      function maj() {
        var T = App.filtrer(App.etat.M.articles, bar.f()), Z = T.filter(function (a) { return a.concerne; }), vue = V.vue || 'ZG'; if (vue === 'ZG' && !Z.length && T.length) vue = 'TOUS';
        var L = vue === 'ZG' ? Z : T, I = C.indicateurs(L);
        res.innerHTML = ''; res.appendChild(App.segments([{ id: 'ZG', t: 'Zingage / Galva', n: Z.length }, { id: 'TOUS', t: 'Tous les articles', n: T.length }], vue, function (id) { V.vue = id; maj(); }));
        res.appendChild(App.el('<p class="resume">' + f.pl(I.nbArticles, 'article') + ' · à envoyer <b>' + f.n0(I.qteAEnvoyer) + '</b> · envoyé <b>' + f.n0(I.qteEnvoyee) + '</b> · reçu <b>' + f.n0(I.qteRecue) + '</b> · chez l\'atelier <b>' + f.n0(I.qteChez) + '</b></p>'));
        res.appendChild(App.table({ nom: 'Articles', memo: 'articles' + vue, colonnes: App.colsArticles({ envoyer: true, client: true }), lignes: L, tri: { t: 'Date exigée', sens: -1 }, export: 'Articles', unite: 'article', clic: function (a) { App.aller(App.urlArticle(a)); }, actions: App.actionsArticle }));
      }
    }
  };

  /* ---------- Fiche affaire ---------- */
  App.pages.affaire = {
    titre: 'Affaire', module: 'affaires', parent: 'affaires',
    rendre: function (z, args, V) {
      var M = App.etat.M, A = M.parBci[args[0]];
      if (!A) { z.innerHTML = App.entete({ titre: 'Affaire introuvable', fil: '<a href="#/affaires">Affaires BCI</a>' }) + App.vide('Aucune affaire à ce nom', 'Elle a peut-être été renommée dans DONNE.', '<a class="b" href="#/affaires">Voir les affaires</a>'); return; }
      if (V.cle !== A.cle) { V.cle = A.cle; V.vue = 'articles'; }
      z.innerHTML = App.entete({ fil: '<a href="#/affaires">Affaires BCI</a>', titre: 'BCI ' + e(A.bci) + ' ' + App.badgeAffaire(A), sous: e(A.client || 'Client non identifié') + ' · ' + f.pl(A.nbOF, 'OF', 'OF') + ' · ' + f.pl(A.nbArticles, 'article'), actions: App.boutonsDoc });
      z.appendChild(App.el('<section class="avancement compact"><div class="av-taux"><span>Traité</span><strong>' + f.p(A.taux) + '</strong></div><div class="av-corps">' + App.reglet(A.taux) + '<dl><div><dt>À envoyer</dt><dd>' + f.n0(A.qteAEnvoyer) + '</dd></div><div><dt>Envoyé</dt><dd>' + f.n0(A.qteEnvoyee) + '</dd></div><div><dt>Reçu</dt><dd>' + f.n0(A.qteRecue) + '</dd></div><div class="' + (A.qteChez ? 'reste' : '') + '"><dt>Chez l\'atelier</dt><dd>' + f.n0(A.qteChez) + '</dd></div><div><dt>Prochaine date exigée</dt><dd>' + f.d(A.prochaineDate) + '</dd></div><div><dt>Retour prévu</dt><dd>' + f.d(A.retourPrevu) + '</dd></div></dl></div></section>'));
      var b = C.sansAccent(A.bci), de = function (l) { return l.filter(function (o) { return C.sansAccent(o.bci) === b; }); };
      var cmd = de(M.commandes), st = de(M.sousTraitance), trt = App.journalTraitement(de(M.envois), de(M.receptionsTrt));
      var vues = [{ id: 'articles', t: 'Articles', n: A.nbArticles }];
      if (App.peut('traitement')) vues.push({ id: 'trt', t: 'Zingage / Galva', n: trt.length });
      if (App.peut('receptions')) vues.push({ id: 'cmd', t: 'Réceptions', n: cmd.length });
      if (App.peut('soustraitance')) vues.push({ id: 'st', t: 'Sous-traitance', n: st.length });
      var res = App.el('<div class="pile"></div>'); z.appendChild(res); vue();
      function vue() {
        res.innerHTML = ''; res.appendChild(App.segments(vues, V.vue, function (id) { V.vue = id; vue(); }));
        var o = V.vue === 'articles' ? { memo: 'affaire' + A.cle, colonnes: App.colsArticles({ sansBci: true, envoyer: true }), lignes: A.articles, tri: { t: 'Date exigée', sens: 1 }, unite: 'article', clic: function (a) { App.aller(App.urlArticle(a)); }, actions: App.actionsArticle }
          : V.vue === 'cmd' ? { colonnes: App.colsCommandes(), lignes: cmd, unite: 'commande', actions: App.actionsCommandes() }
          : V.vue === 'st' ? { colonnes: App.colsSousTraitance(), lignes: st, unite: 'opération', actions: App.actionsSousTraitance() }
          : { colonnes: App.colsTraitement().concat([App.colActions('TRT_ENVOIS')]), lignes: trt, unite: 'opération', actions: App.actionsJournal };
        res.appendChild(App.table(Object.assign({ nom: 'BCI ' + A.bci, export: 'BCI ' + A.bci + ' ' + V.vue, vide: App.vide('Aucune opération', 'Rien n\'a encore été enregistré ici pour cette affaire.') }, o)));
      }
      App.brancherDoc(App.$('.page-tete', z), function () {
        return { titre: 'Affaire BCI ' + A.bci, sousTitre: (A.client || 'Client non identifié') + ' - situation au ' + f.d(App.etat.jour), fichier: 'BCI ' + A.bci, paysage: true, blocs: [
          { t: 'chiffres', items: [['À envoyer', f.n0(A.qteAEnvoyer)], ['Envoyé', f.n0(A.qteEnvoyee)], ['Reçu', f.n0(A.qteRecue)], ['Chez l\'atelier', f.n0(A.qteChez)], ['Traité', f.p(A.taux)], ['Statut', C.STATUTS_AFFAIRE[A.statut].libelle]] },
          App.bloc('Articles', App.colsArticles({ sansBci: true }), A.articles, ['', 'Total', '', f.n(A.articles.reduce(function (n, a) { return n + (a.qte || 0); }, 0)), f.n(A.qteAEnvoyer), f.n(A.qteEnvoyee), f.n(A.qteRecue), f.n(A.qteChez), '', '', ''])
        ].concat(trt.length ? [App.bloc('Zingage / Galva', App.colsTraitement(), trt)] : [], cmd.length ? [App.bloc('Réceptions attendues', App.colsCommandes(), cmd)] : [], st.length ? [App.bloc('Sous-traitance', App.colsSousTraitance(), st)] : []) };
      });
    }
  };

  /* ---------- Fiche OF / article ---------- */
  function pagesOf(z, liste, choisi, of) {
    var M = App.etat.M, a = liste.filter(function (x) { return x.cle === choisi; })[0] || liste[0], couts = App.peut('couts');
    var bcis = Object.keys(liste.reduce(function (o, x) { o[x.bci] = 1; return o; }, {}));
    var t = a.trt, journal = App.journalTraitement(a.envois, a.receptionsTrt);
    var cmds = M.commandes.filter(function (c) { return c.cle === a.cle || (!c.cle && of && c.of === of && c.type === 'Article' && C.sansAccent(c.bci) === C.sansAccent(a.bci)); });
    var enAttente = a.envois.filter(function (x) { return !x.suivi.complet; }).length;
    var actions = App.bouton('traitement', 'A', 'Envoi traitement', 'data-op="envoi" title="Ajouter un envoi au zingage ou à la galva"', 'b-p') +
      App.bouton('traitement', 'A', 'Réception traitement', 'data-op="reception"' + (enAttente ? ' title="Ajouter une réception après traitement"' : ' disabled title="Aucun envoi en attente de retour pour cet article"')) + App.bouton('soustraitance', 'A', 'Sous-traitance', 'data-op="st"') +
      (App.peut('historique') ? '<button type="button" class="b" data-op="historique">' + App.ic('historique', 16) + 'Historique</button>' : '') + App.boutonsDoc;
    z.innerHTML = App.entete({ fil: '<a href="#/affaires">Affaires BCI</a><i>/</i>' + bcis.map(App.lienBci).join(', '), titre: of ? 'OF ' + e(of) : e(a.article), sous: liste.length > 1 ? f.pl(liste.length, 'article') + ' dans cet OF' : of ? e(a.article) : 'Article sans N° OF dans DONNE', actions: actions });

    if (liste.length > 1) {
      var ch = App.el('<div class="onglets-art" role="tablist" aria-label="Articles de cet OF">' + liste.map(function (x) {
        return '<a role="tab" aria-selected="' + (x === a) + '" href="' + App.urlArticle(x) + '">' + App.images.vignette(x).replace(/<button type="button"/, '<span').replace(/<\/button>/, '</span>').replace(/ data-zoom="[^"]*"/, '') + '<span><b>' + e(x.article) + '</b><small>' + (x.suivi ? f.n(x.qteRecue) + ' / ' : 'Qte ') + f.n(x.qte) + '</small></span></a>';
      }).join('') + '</div>');
      z.appendChild(ch); setTimeout(function () { var s = App.$('[aria-selected=true]', ch); if (s) ch.scrollLeft = s.offsetLeft - 60; }, 0);
    }

    z.appendChild(App.el('<section class="fiche"><div class="fiche-img">' + App.images.vignette(a, 'grande') + (App.peut('administration') ? '<button type="button" class="ctl-img" data-op="image">Contrôler cette image</button>' : '') + '</div><div class="fiche-corps"><div class="fiche-tete"><h2>' + e(a.article) + '</h2>' + App.badgeStatut(a) + '</div>' +
      App.paires([['BCI-Destination', App.lienBci(a.bci)], ['Client', e(a.client || '—')], ['N° OF', e(a.of || '—')], ['Qte demandée', '<b>' + f.n(a.qte) + '</b>'], ['Couleur / traitement', e(a.couleur || '—')], ["Date exigée d'expédition", f.d(a.dateExigee)], ["Date réelle d'export", f.d(a.dateReelle)],
        ['Poids unitaire avant traitement', f.kg(a.poidsAvant)], ['Poids unitaire après traitement', f.kg(a.poidsApres)], ['Ligne dans DONNE', a.ligne]]) +
      '<div class="fiche-av"><div>' + App.jauge(a.suivi && a.qte ? Math.min(1, a.qteRecue / a.qte) : null) + '</div><span>À envoyer <b>' + f.n(a.qteAEnvoyer) + '</b></span><span>Envoyé <b>' + f.n(a.qteEnvoyee) + '</b></span><span>Reçu <b>' + f.n(a.qteRecue) + '</b></span><span>Chez l\'atelier <b>' + f.n(a.qteChez) + '</b></span></div>' +
      (a.anomalies.length ? '<p class="note t-alerte">' + App.ic('alertes', 16) + '<span>À vérifier dans DONNE : ' + a.anomalies.map(function (k) { return e(C.ANOMALIES[k].libelle); }).join(' ; ') + '.</span></p>' : '') + '</div></section>'));

    var ecart = t.nbEnvois && t.nbReceptions ? t.ecartPoids : null;
    z.appendChild(App.section('Poids et coûts de traitement', App.bandeau([
      { l: 'Poids théorique avant', v: f.kg(a.poidsTheoAvant), s: 'Qte × poids unitaire' }, { l: 'Poids théorique après', v: f.kg(a.poidsTheoApres), s: 'Qte × poids unitaire' },
      { l: 'Poids réel envoyé', v: f.kg(t.nbEnvois ? t.poidsEnvoye : null), s: f.n(t.qteEnvoyee) + ' pièces' }, { l: 'Poids réel reçu', v: f.kg(t.nbReceptions ? t.poidsRecu : null), s: ecart === null ? f.n(t.qteRecue) + ' pièces' : 'écart ' + (ecart > 0 ? '+' : '') + f.kg(ecart) },
      couts && { l: 'Coût des envois', v: f.dt(t.nbEnvois ? t.coutEnvois : null), s: t.envoisSansTarif ? f.pl(t.envoisSansTarif, 'envoi') + ' sans tarif' : '' , ton: t.envoisSansTarif ? 'alerte' : '' }, couts && { l: 'Coût des réceptions', v: f.dt(t.nbReceptions ? t.coutReceptions : null), s: t.receptionsSansTarif ? f.pl(t.receptionsSansTarif, 'réception') + ' sans tarif' : '', ton: t.receptionsSansTarif ? 'alerte' : '' },
      couts && { l: 'Coût total', v: f.dt(t.nbEnvois ? t.coutTotal : null), s: t.qteEnvoyee && t.coutTotal ? f.dt(C.arrondi(t.coutTotal / t.qteEnvoyee, 3)) + ' par pièce' : '' }, couts && { l: 'Coût moyen par kg', v: f.dt(t.coutMoyenKg), s: 'sur le poids envoyé' }
    ])));
    if (couts && liste.length > 1) {
      var tot = C.resumeTraitement([].concat.apply([], liste.map(function (x) { return x.envois; })), [].concat.apply([], liste.map(function (x) { return x.receptionsTrt; })));
      if (tot.nbEnvois) z.appendChild(App.el('<p class="resume">Total de l\'OF : ' + f.kg(tot.poidsEnvoye) + ' envoyés, ' + f.kg(tot.poidsRecu) + ' reçus, <b>' + f.dt(tot.coutTotal) + '</b>.</p>'));
    }
    var tab = function (titre, cols, lignes, table, o) { z.appendChild(App.section(titre, App.table(Object.assign({ nom: titre, colonnes: cols, lignes: lignes, parPage: 20, unite: 'opération', export: titre + ' ' + (of || a.article) }, o)))); };
    if (App.peut('traitement')) tab('Envois et réceptions zingage / galva', App.colsTraitement({ sansArticle: true }).concat([App.colActions('TRT_ENVOIS')]), journal, 0, { actions: App.actionsJournal, vide: App.vide('Aucune opération', 'Les envois et réceptions de traitement de cet article apparaîtront ici.') });
    if (App.peut('soustraitance') && a.sousTraitance.length) tab('Sous-traitance', App.colsSousTraitance({ court: true }), a.sousTraitance, 0, { actions: App.actionsSousTraitance() });
    if (App.peut('receptions') && cmds.length) tab('Réceptions', App.colsCommandes({ court: true }), cmds, 0, { actions: App.actionsCommandes() });

    z.onclick = function (ev) {
      var b = ev.target.closest('[data-op]'); if (!b) return;
      var d = { defauts: { cle: a.cle }, fige: 'cle' };
      if (b.dataset.op === 'image') App.images.controler(a);
      if (b.dataset.op === 'envoi') App.saisir('TRT_ENVOIS', d);
      if (b.dataset.op === 'st') App.saisir('SOUS_TRAITANCE', d);
      if (b.dataset.op === 'reception') App.actionsArticle.recevoir(a);
      if (b.dataset.op === 'historique') App.voirHistorique(of ? { of: of } : { cle: a.cle }, 'Historique ' + (of ? 'de l\'OF ' + of : 'de l\'article'));
    };
    App.brancherDoc(App.$('.page-tete', z), function () {
      return App.images.obtenir(a.cle).then(function (img) {
        var tr = a.trt;
        return { titre: (of ? 'OF ' + of : 'Article sans OF'), sousTitre: 'BCI ' + a.bci + ' - ' + a.article, fichier: (of ? 'OF ' + of + ' ' : '') + a.article, blocs: [
          { t: 'fiche', titre: 'Article', image: img, paires: [['BCI-Destination', a.bci], ['Client', a.client || '—'], ['N° OF', a.of || '—'], ['Article', a.article], ['Qte', f.n(a.qte)], ['Couleur / traitement', a.couleur || '—'], ["Date exigée d'expédition", f.d(a.dateExigee)], ["Date réelle d'export", f.d(a.dateReelle)], ['Quantité envoyée', f.n(a.qteEnvoyee)], ['Quantité reçue', f.n(a.qteRecue)], ['Poids UN avant traitement', f.kg(a.poidsAvant)], ['Poids UN après traitement', f.kg(a.poidsApres)], ['Statut', C.STATUTS[a.statut].libelle + (a.joursRetard ? ' (' + a.joursRetard + ' j)' : '')], ['Poids théorique avant', f.kg(a.poidsTheoAvant)], ['Poids théorique après', f.kg(a.poidsTheoApres)]] },
          { t: 'chiffres', items: [['Poids envoyé', f.kg(tr.nbEnvois ? tr.poidsEnvoye : null)], ['Poids reçu', f.kg(tr.nbReceptions ? tr.poidsRecu : null)]].concat(couts ? [['Coût des envois', f.dt(tr.nbEnvois ? tr.coutEnvois : null)], ['Coût des réceptions', f.dt(tr.nbReceptions ? tr.coutReceptions : null)], ['Coût total', f.dt(tr.nbEnvois ? tr.coutTotal : null)], ['Coût moyen par kg', f.dt(tr.coutMoyenKg)]] : []) },
          App.bloc('Envois et réceptions zingage / galva', App.colsTraitement({ sansArticle: true }), journal, couts && journal.length ? ['Total', '', '', '', '', '', f.dt(tr.coutTotal), '', '', '', '', ''] : null)
        ].concat(a.sousTraitance.length ? [App.bloc('Sous-traitance', App.colsSousTraitance({ court: true }), a.sousTraitance)] : [], cmds.length ? [App.bloc('Réceptions', App.colsCommandes({ court: true }), cmds)] : []), paysage: true };
      });
    });
  }
  function introuvable(z, quoi) { z.innerHTML = App.entete({ titre: quoi + ' introuvable', fil: '<a href="#/articles">Articles</a>' }) + App.vide('Aucun article trouvé', 'Le numéro a peut-être changé dans DONNE. Actualisez les données ou recherchez l\'article.', '<a class="b" href="#/articles">Voir les articles</a>'); }

  App.pages.of = { titre: 'Fiche OF', module: 'affaires', parent: 'articles', rendre: function (z, args) { var l = App.etat.M.ofs[args[0]]; if (l) pagesOf(z, l, args[1], args[0]); else introuvable(z, 'OF ' + e(args[0])); } };
  App.pages.article = { titre: 'Fiche article', module: 'affaires', parent: 'articles', rendre: function (z, args) { var a = App.etat.M.parCle[args[0]]; if (a) pagesOf(z, a.of ? App.etat.M.ofs[a.of] : [a], a.cle, a.of); else introuvable(z, 'Article'); } };
})();


/* ==========================================================================
 * 12_pages_operations.js
 * ========================================================================== */
/** Réceptions, sous-traitance, zingage / galva. */
(function () {
  'use strict';
  var e = App.e, f = App.f, C = Calculs, K = App.colonne, col = App.col;

  /* ---------- Colonnes ---------- */
  App.colsCommandes = function (o) {
    o = o || {};
    var l = [App.colTexte('Nature', 'type')]; if (!o.court) l.push(col.bci, col.of);
    return l.concat([K('Désignation', function (c) { return c.designation; }, '', { x: 'col-art' }), col.etat, App.colDate('Date prévue', 'datePrevue'), col.attendu('Commandé', 'qteCommandee'), col.recu, col.aRecevoir, App.colTexte('Unité', 'unite'),
      App.colTexte('Fournisseur', 'fournisseur'), App.colTexte('N° BC', 'numBC'), K('Dernière réception', function (c) { return c.suivi.derniereReception; }, 'd', { x: 'col-date' }), App.colActions('COMMANDES', function (c) { return !c.suivi.complet && App.peut('receptions', 'A') ? '<button type="button" class="b b-s" data-act="recevoir">Réceptionner</button>' : ''; })]);
  };
  App.actionsCommandes = function () { return App.actionsStd('COMMANDES', { recevoir: function (c) { App.saisir('RECEPTIONS', { defauts: { commandeId: c.id }, fige: 'commandeId' }); } }); };
  App.colsSousTraitance = function (o) {
    o = o || {};
    var l = [App.colTexte('Sous-traitant', 'sousTraitant'), App.colTexte('Opération', 'operation')]; if (!o.court) l.push(col.bci, col.of, col.article);
    return l.concat([col.etat, App.colDate('Retour prévu', 'datePrevue'), col.attendu('Envoyé', 'qte'), col.recu, col.aRecevoir, App.colDate("Date d'envoi", 'dateEnvoi')], o.enCours ? [] : [K('Retour réel', function (x) { return x.suivi.complet ? x.suivi.dateFin : ''; }, 'd', { x: 'col-date' })], [App.colDate('Date exigée', 'dateExigee'),
      K("Retour trop tardif", function (x) { return x.suivi.risque ? 'Oui' : 'Non'; }, '', { h: function (x) { return x.suivi.risque ? '<span class="badge t-danger">Oui</span>' : '<span class="doux">Non</span>'; } }),
      App.colActions('SOUS_TRAITANCE', function (x) { return !x.suivi.complet && App.peut('soustraitance', 'A') ? '<button type="button" class="b b-s" data-act="retour">Retour</button>' : ''; })]);
  };
  App.actionsSousTraitance = function () { return App.actionsStd('SOUS_TRAITANCE', { retour: function (x) { App.saisir('ST_RETOURS', { defauts: { operationId: x.id }, fige: 'operationId' }); } }); };

  /** Ossature commune : en-tête, filtres, segments, tableau. */
  function pageListe(z, o) {
    z.innerHTML = App.entete({ titre: o.titre, sous: o.sous, actions: o.actions });
    var bar = App.barreFiltres(Object.assign({ surChangement: maj }, o.filtres)), res = App.el('<div class="pile"></div>');
    z.appendChild(bar); z.appendChild(res);
    z.addEventListener('click', function (ev) { var b = ev.target.closest('[data-op]'); if (b) o.ops[b.dataset.op](); });
    function maj() {
      var d = o.donnees(bar.f()), v = d.vues.filter(function (x) { return x.id === o.V.vue; })[0] || d.vues[0]; o.V.vue = v.id;
      res.innerHTML = ''; if (d.kpi) res.appendChild(App.el(App.bandeau(d.kpi)));
      res.appendChild(App.segments(d.vues.map(function (x) { return { id: x.id, t: x.t, n: x.n !== undefined ? x.n : x.lignes ? x.lignes.length : undefined }; }), v.id, function (id) { o.V.vue = id; maj(); }));
      if (v.note) res.appendChild(App.el('<p class="resume">' + v.note + '</p>'));
      if (v.contenu) res.appendChild(v.contenu()); else res.appendChild(App.table(Object.assign({ nom: v.t, memo: o.titre + v.id, export: o.titre + ' ' + v.t }, v)));
    }
    maj();
  }

  /* ---------- Réceptions ---------- */
  App.pages.receptions = {
    titre: 'Réceptions', module: 'receptions', ic: 'receptions',
    rendre: function (z, args, V) {
      var vide = App.vide('Aucune commande attendue', 'Ajoutez les articles et matières premières commandés : l\'application calcule le reste à recevoir et signale les retards.', App.bouton('receptions', 'A', 'Ajouter une commande', 'data-op="commande"', 'b-p'));
      pageListe(z, { V: V, titre: 'Réceptions', sous: 'Articles et matières premières attendus des fournisseurs.', filtres: { sans: ['statut'], dates: 'Date prévue' },
        actions: App.bouton('receptions', 'A', 'Ajouter une commande', 'data-op="commande"') + App.bouton('receptions', 'A', 'Enregistrer une réception', 'data-op="reception"', 'b-p'), ops: { commande: function () { App.saisir('COMMANDES'); }, reception: function () { App.saisir('RECEPTIONS'); } },
        donnees: function (F) {
          var M = App.etat.M, L = App.filtrerOps(M.commandes, 'datePrevue', F), N = L.filter(function (c) { return !c.suivi.complet; }), R = N.filter(function (c) { return c.suivi.etat === 'EN_RETARD'; });
          var parId = {}; M.commandes.forEach(function (c) { parId[c.id] = c; });
          var H = App.filtrerOps(M.receptions, 'dateReception', F).slice().sort(function (a, b) { return a.dateReception < b.dateReception ? 1 : -1; }), t = { colonnes: App.colsCommandes(), unite: 'commande', actions: App.actionsCommandes(), tri: { t: 'Date prévue', sens: 1 }, vide: M.commandes.length ? undefined : vide };
          var vue = function (id, titre, l) { return Object.assign({}, t, { id: id, t: titre, lignes: l }); };
          return { kpi: [{ l: 'Commandes suivies', v: f.n0(L.length), s: f.n0(L.length - N.length) + ' entièrement reçues' }, { l: 'Non reçues', v: f.n0(N.length), s: 'reçues en partie : ' + f.n0(N.filter(function (c) { return c.suivi.qteRecue > 0; }).length) }, { l: 'Livraisons en retard', v: f.n0(R.length), ton: R.length ? 'danger' : '', s: 'date prévue dépassée' }],
            vues: [vue('attente', 'Non reçues', N), vue('retard', 'En retard', R), vue('mp', 'Matières premières', L.filter(function (c) { return c.type !== 'Article'; })), vue('recu', 'Reçues', L.filter(function (c) { return c.suivi.complet; })),
              { id: 'hist', t: 'Historique des réceptions', lignes: H, unite: 'réception', actions: App.actionsStd('RECEPTIONS'), colonnes: [App.colDate('Date de réception', 'dateReception'), col.bci, col.of, K('Désignation', function (r) { return r.designation; }, '', { x: 'col-art' }), K('Fournisseur', function (r) { return (parId[r.commandeId] || {}).fournisseur; }), K('Quantité reçue', function (r) { return C.nombre(r.qte); }, 'n'), K('Unité', function (r) { return (parId[r.commandeId] || {}).unite; }), K('Reste sur la commande', function (r) { return parId[r.commandeId] ? parId[r.commandeId].suivi.qteRestante : null; }, 'n'), col.bl, col.obs, App.colActions('RECEPTIONS')] }] };
        } });
    }
  };

  /* ---------- Sous-traitance ---------- */
  App.pages['sous-traitance'] = {
    titre: 'Sous-traitance', module: 'soustraitance', ic: 'soustraitance',
    rendre: function (z, args, V) {
      pageListe(z, { V: V, titre: 'Sous-traitance', sous: 'Articles confiés à l\'extérieur. Le zingage et la galva, facturés au kilo, se suivent dans leur propre module.', filtres: { sans: ['statut'], dates: 'Date d\'envoi' },
        actions: App.bouton('soustraitance', 'A', 'Envoyer en sous-traitance', 'data-op="envoi"') + App.bouton('soustraitance', 'A', 'Enregistrer un retour', 'data-op="retour"', 'b-p'), ops: { envoi: function () { App.saisir('SOUS_TRAITANCE'); }, retour: function () { App.saisir('ST_RETOURS'); } },
        donnees: function (F) {
          var M = App.etat.M, L = App.filtrerOps(M.sousTraitance, 'dateEnvoi', F), N = L.filter(function (o) { return !o.suivi.complet; }), R = N.filter(function (o) { return o.suivi.etat === 'EN_RETARD'; }), Q = N.filter(function (o) { return o.suivi.risque; });
          var H = App.filtrerOps(M.stRetours, 'dateReception', F).slice().sort(function (a, b) { return a.dateReception < b.dateReception ? 1 : -1; });
          var t = { colonnes: App.colsSousTraitance({ enCours: true }), unite: 'opération', actions: App.actionsSousTraitance(), tri: { t: 'Retour prévu', sens: 1 }, vide: M.sousTraitance.length ? undefined : App.vide('Aucune opération de sous-traitance', 'Enregistrez un envoi : l\'application suit les quantités à récupérer et compare le retour prévu à la date exigée d\'expédition.', App.bouton('soustraitance', 'A', 'Envoyer en sous-traitance', 'data-op="envoi"', 'b-p')) };
          var vue = function (id, titre, l) { return Object.assign({}, t, { id: id, t: titre, lignes: l }); };
          return { kpi: [{ l: 'Chez les sous-traitants', v: f.n0(N.reduce(function (s, o) { return s + o.suivi.qteRestante; }, 0)), s: f.pl(N.length, 'opération') + ' en cours' }, { l: 'Retours en retard', v: f.n0(R.length), ton: R.length ? 'danger' : '', s: 'retour prévu dépassé' }, { l: 'Retours trop tardifs', v: f.n0(Q.length), ton: Q.length ? 'alerte' : '', s: 'retour après la date exigée' }],
            vues: [vue('cours', 'En cours', N), vue('retard', 'En retard', R), vue('risque', 'Retour trop tardif', Q), Object.assign(vue('fini', 'Terminées', L.filter(function (o) { return o.suivi.complet; })), { colonnes: App.colsSousTraitance(), tri: { t: 'Retour réel', sens: -1 } }),
              { id: 'hist', t: 'Historique des retours', lignes: H, unite: 'retour', actions: App.actionsStd('ST_RETOURS'), colonnes: [App.colDate('Date de réception', 'dateReception'), App.colTexte('Sous-traitant', 'sousTraitant'), col.bci, col.of, col.article, K('Quantité reçue', function (r) { return C.nombre(r.qte); }, 'n'), col.bl, col.obs, App.colActions('ST_RETOURS')] }] };
        } });
    }
  };

  /* ---------- Zingage / Galva ---------- */
  function resumer(titre, l, cle, lien) {
    var g = {}, ordre = [];
    l.forEach(function (o) { var k = cle(o); if (!g[k]) { g[k] = []; ordre.push(k); } g[k].push(o); });
    return ordre.map(function (k) { var x = g[k]; return Object.assign({ groupe: k, lien: lien ? lien(x[0]) : '', ref: x[0] }, C.resumeTraitement(x.filter(function (o) { return o.type === 'Envoi'; }), x.filter(function (o) { return o.type !== 'Envoi'; }))); });
  }
  // parMois : un envoi et son retour tombent souvent sur deux mois différents. L'écart de poids et le coût moyen au kg n'y auraient aucun sens.
  App.colsCouts = function (premieres, parMois) {
    var l = premieres.concat([K('Envoyé', function (r) { return r.qteEnvoyee; }, 'n'), K('Reçu', function (r) { return r.qteRecue; }, 'n'), K('Poids envoyé', function (r) { return r.poidsEnvoye; }, 'kg'), K('Poids reçu', function (r) { return r.poidsRecu; }, 'kg')]);
    if (!parMois) l.push(K('Écart de poids', function (r) { return r.nbEnvois && r.nbReceptions ? r.ecartPoids : null; }, 'kg'));
    if (App.peut('couts')) l.push(K('Coût envois', function (r) { return r.coutEnvois; }, 'dt'), K('Coût réceptions', function (r) { return r.coutReceptions; }, 'dt'), K('Coût total', function (r) { return r.coutTotal; }, 'dt', { h: function (r) { return '<b>' + f.dt(r.coutTotal) + '</b>' + (r.envoisSansTarif + r.receptionsSansTarif ? ' <span class="tx-alerte" title="Certaines opérations n\'ont pas de tarif : total incomplet">incomplet</span>' : ''); } }));
    if (App.peut('couts') && !parMois) l.push(K('Moyen / kg', function (r) { return r.coutMoyenKg; }, 'dt'));
    return l;
  };
  App.groupesCouts = function (J) {
    return {
      article: { t: 'Par article', cols: [col.bci, col.of, col.article], l: resumer('', J, function (o) { return o.cle; }).map(function (r) { return Object.assign(r, { bci: r.ref.bci, of: r.ref.of, article: r.ref.article, cle: r.ref.cle }); }) },
      of: { t: 'Par OF', cols: [col.of, col.bci], l: resumer('', J, function (o) { return o.of || '(sans OF) ' + o.bci; }).map(function (r) { return Object.assign(r, { bci: r.ref.bci, of: r.ref.of, cle: r.ref.cle }); }) },
      bci: { t: 'Par affaire', cols: [col.bci, K('Client', function (r) { return App.clientDe(r.bci); })], l: resumer('', J, function (o) { return C.sansAccent(o.bci); }).map(function (r) { return Object.assign(r, { bci: r.ref.bci }); }) },
      traitement: { t: 'Par traitement', cols: [K('Traitement', function (r) { return r.groupe; })], l: resumer('', J, function (o) { return o.traitement; }) },
      mois: { t: 'Par mois', cols: [K('Mois', function (r) { return r.groupe; }, '', { txt: function (r) { return f.moisLong(r.groupe); } })], l: resumer('', J, function (o) { return o.date.slice(0, 7); }).sort(function (a, b) { return a.groupe < b.groupe ? 1 : -1; }) }
    };
  };

  App.pages.traitement = {
    titre: 'Zingage / Galva', module: 'traitement', ic: 'traitement',
    rendre: function (z, args, V) {
      var couts = App.peut('couts');
      pageListe(z, { V: V, titre: 'Zingage / Galva', sous: 'Un même camion peut transporter plusieurs articles. Chaque article garde son poids pesé' + (couts ? ', son tarif et son coût.' : '.'), filtres: { sans: ['statut'], dates: 'Opération' },
        actions: App.bouton('traitement', 'A', 'Enregistrer un envoi', 'data-op="envoi"') + App.bouton('traitement', 'A', 'Enregistrer une réception', 'data-op="reception"', 'b-p'),
        ops: { envoi: function () { App.saisir('TRT_ENVOIS'); }, reception: function () { App.saisir('TRT_RECEPTIONS'); }, tarif: function () { App.saisir('TARIFS'); }, appliquer: appliquer },
        donnees: function (F) {
          var M = App.etat.M, J = App.filtrerOps(App.journalTraitement(M.envois, M.receptionsTrt), 'date', F), t = C.resumeTraitement(J.filter(function (o) { return o.type === 'Envoi'; }), J.filter(function (o) { return o.type !== 'Envoi'; }));
          var att = App.filtrerOps(M.envois, 'dateEnvoi', F).filter(function (o) { return !o.suivi.complet; }), G = App.groupesCouts(J), aEnv = App.filtrer(M.articles, { bci: F.bci, client: F.client }).filter(function (a) { return a.qteAEnvoyer > 0; }), manque = t.envoisSansTarif + t.receptionsSansTarif;
          var vide = App.vide('Aucune opération', 'Enregistrez un premier envoi au zingage ou à la galva. Sa réception, partielle ou totale, s\'y rattachera.', App.bouton('traitement', 'A', 'Enregistrer un envoi', 'data-op="envoi"', 'b-p'));
          var vues = [{ id: 'journal', t: 'Opérations', lignes: J, colonnes: App.colsTraitement().concat([App.colActions('TRT_ENVOIS')]), actions: App.actionsJournal, unite: 'opération', vide: J.length || M.envois.length ? undefined : vide },
            { id: 'envoyer', t: 'À envoyer', lignes: aEnv, colonnes: App.colsArticles({ client: true, envoyer: true }), unite: 'article', tri: { t: 'Date exigée', sens: 1 }, actions: App.actionsArticle, clic: function (a) { App.aller(App.urlArticle(a)); }, vide: App.vide('Rien à envoyer', 'Aucun article à zinguer ou à galvaniser n\'est en attente d\'envoi.') },
            { id: 'attente', t: 'En attente de retour', lignes: att, unite: 'envoi', tri: { i: 1, sens: 1 }, actions: { recevoir: function (o) { App.saisir('TRT_RECEPTIONS', { defauts: { envoiId: o.id } }); } },
              colonnes: [App.colTexte('Traitement', 'traitement'), App.colDate("Date d'envoi", 'dateEnvoi'), App.colTexte('Atelier', 'sousTraitant'), col.bci, col.of, col.article, col.etat, col.attendu('Envoyé', 'qte'), col.recu, col.aRecevoir, K('Poids envoyé', function (o) { return C.nombre(o.poids); }, 'kg'), App.colDate('Retour prévu', 'datePrevue'), App.colDate('Date exigée', 'dateExigee'), K('Retour trop tardif', function (o) { return o.suivi.risque ? 'Oui' : 'Non'; }, '', { h: function (o) { return o.suivi.risque ? '<span class="badge t-danger">Oui</span>' : '<span class="doux">Non</span>'; } }), { t: '', x: 'col-act', h: function () { return App.peut('traitement', 'A') ? '<button type="button" class="b b-s" data-act="recevoir">Réceptionner</button>' : ''; } }] }];
          Object.keys(G).forEach(function (k) { vues.push({ id: k, t: G[k].t, n: k === 'traitement' ? undefined : G[k].l.length, lignes: G[k].l, colonnes: App.colsCouts(G[k].cols, k === 'mois'), unite: 'ligne', contenu: k !== 'mois' || !couts || !G.mois.l.length ? undefined : function () {
            var p = App.el('<div class="pile"></div>'), ms = G.mois.l.slice().reverse().slice(-18);
            p.appendChild(App.el('<section class="carte"></section>')).appendChild(App.barres({ titre: 'Coût par mois', empile: true, format: f.dt, h: 210, series: [{ nom: 'Envois', c: '#14607C' }, { nom: 'Réceptions', c: '#7FB3C6' }], donnees: ms.map(function (r) { return { l: f.mois(r.groupe), titre: f.moisLong(r.groupe), v: [r.coutEnvois, r.coutReceptions], note: 'Total : ' + f.dt(r.coutTotal) }; }) }));
            p.appendChild(App.table({ nom: 'Par mois', colonnes: App.colsCouts(G.mois.cols, true), lignes: G.mois.l, unite: 'mois', export: 'Zingage Galva par mois' })); return p;
          } }); });
          if (couts) vues.push({ id: 'tarifs', t: 'Tarifs au kg', n: App.etat.ref.tarifs.filter(function (x) { return x.statut !== 'ANNULE'; }).length, contenu: tarifs });
          return { kpi: [{ l: 'Poids envoyé', v: f.kg(t.poidsEnvoye), s: f.n0(t.qteEnvoyee) + ' pièces' }, { l: 'Poids reçu', v: f.kg(t.poidsRecu), s: f.n0(t.qteRecue) + ' pièces' }, { l: 'Écart de poids', v: t.nbReceptions ? (t.ecartPoids > 0 ? '+' : '') + f.kg(t.ecartPoids) : '—', s: 'reçu − envoyé' },
              couts && { l: 'Coût des envois', v: f.dt(t.coutEnvois), s: f.pl(t.nbEnvois, 'envoi') }, couts && { l: 'Coût des réceptions', v: f.dt(t.coutReceptions), s: f.pl(t.nbReceptions, 'réception') }, couts && { l: 'Coût total', v: f.dt(t.coutTotal), s: manque ? f.pl(manque, 'opération') + ' sans tarif' : t.coutMoyenKg !== null ? f.dt(t.coutMoyenKg) + ' par kg' : '', ton: manque ? 'alerte' : '' }], vues: vues };
        } });

      function tarifs() {
        var T = App.etat.ref.tarifs.filter(function (x) { return x.statut !== 'ANNULE'; }), M = App.etat.M, manque = M.envois.concat(M.receptionsTrt).filter(function (o) { return C.nombre(o.tarifKg) === null; }).length;
        return App.section('Tarifs au kg', App.table({ nom: 'Tarifs', lignes: T, unite: 'tarif', tri: { i: 4, sens: -1 }, actions: App.actionsStd('TARIFS'), colonnes: [App.colTexte('Traitement', 'traitement'), App.colTexte('Sens', 'sens'), K('Atelier', function (x) { return x.sousTraitant || 'Tous'; }), K('Tarif au kg', function (x) { return C.nombre(x.tarifKg); }, 'dt'), App.colDate("Date d'effet", 'dateEffet'), App.colTexte('Créé par', 'creePar'), App.colActions('TARIFS')],
          vide: App.vide('Aucun tarif configuré', 'Tant qu\'aucun tarif n\'est saisi, les coûts restent vides. L\'application n\'en propose jamais par défaut.', App.bouton('couts', 'A', 'Ajouter un tarif', 'data-op="tarif"', 'b-p')) }),
          (manque && T.length ? App.bouton('couts', 'M', 'Appliquer aux ' + manque + ' opérations sans tarif', 'data-op="appliquer"', '', 'actualiser') : '') + (T.length ? App.bouton('couts', 'A', 'Ajouter un tarif', 'data-op="tarif"', 'b-p') : ''));
      }
      function appliquer() {
        App.confirmer({ titre: 'Calculer les coûts manquants ?', texte: 'Chaque opération sans tarif reçoit le tarif en vigueur à sa date. Les opérations déjà chiffrées ne changent pas.', oui: 'Calculer' }).then(function (r) {
          if (r) App.enregistrer('tarifsManquants', {}).then(function (x) { App.notifier(x.nombre ? f.pl(x.nombre, 'opération chiffrée', 'opérations chiffrées') + '.' : 'Aucun tarif ne couvre la date de ces opérations.', x.nombre ? 'succes' : 'alerte'); }, App.erreur);
        });
      }
    }
  };
})();


/* ==========================================================================
 * 13_pages_pilotage.js
 * ========================================================================== */
/** Alertes, rapports, échéances, historique. */
(function () {
  'use strict';
  var e = App.e, f = App.f, C = Calculs, K = App.colonne, col = App.col;

  /* ---------- Alertes ---------- */
  App.pages.alertes = {
    titre: 'Alertes', module: 'tableau', ic: 'alertes',
    rendre: function (z, args, V) {
      z.innerHTML = App.entete({ titre: 'Alertes', sous: 'Recalculées à chaque modification. Un envoi à prévoir est signalé ' + App.etat.M.delais.GALVA + ' jours avant la date exigée pour la galva, ' + App.etat.M.delais.ZINGAGE + ' pour le zingage.' });
      var bar = App.barreFiltres({ sans: ['statut'], surChangement: maj }), res = App.el('<div class="pile"></div>'); z.appendChild(bar); z.appendChild(res); maj();
      function maj() {
        var L = App.filtrerOps(App.etat.M.alertes, 'date', bar.f()), T = C.TYPES_ALERTE, n = function (k) { return L.filter(function (a) { return a.type === k; }).length; };
        var types = Object.keys(T).filter(function (k) { return App.peut(T[k].module) && (!T[k].siPresent || n(k)); });
        if (V.vue !== 'TOUTES' && types.indexOf(V.vue) < 0) V.vue = 'TOUTES';
        res.innerHTML = '';
        res.appendChild(App.segments([{ id: 'TOUTES', t: 'Toutes', n: L.length }].concat(types.map(function (k) { return { id: k, t: T[k].libelle, n: n(k) }; })), V.vue, function (id) { V.vue = id; maj(); }));
        var G = { 3: ['Urgent', 'danger'], 2: ['À surveiller', 'alerte'], 1: ['Information', 'neutre'] };
        res.appendChild(App.table({ nom: 'Alertes', memo: 'alertes' + V.vue, export: 'Alertes', unite: 'alerte', lignes: L.filter(function (a) { return V.vue === 'TOUTES' || a.type === V.vue; }), vide: App.vide('Aucune alerte', 'Rien à signaler pour ces critères.'),
          colonnes: [K('Niveau', function (a) { return G[a.gravite][0]; }, '', { sansTri: true, h: function (a) { return '<span class="badge t-' + G[a.gravite][1] + '">' + G[a.gravite][0] + '</span>'; } }), K('Type', function (a) { return T[a.type].libelle; }), col.bci, col.of, col.article, K('Détail', function (a) { return a.message; }, '', { x: 'col-large' }), App.colDate('Échéance', 'date')] }));
      }
    }
  };

  /* ---------- Rapports ---------- */
  var colG = function (t) { return K(t, function (r) { return r.groupe; }); };
  var colsPerf = [K('Articles', function (r) { return r.nbArticles; }, 'n'), K('Suivis', function (r) { return r.nbSuivis; }, 'n'), K('À envoyer', function (r) { return r.qteAEnvoyer; }, 'n'), K('Envoyé', function (r) { return r.qteEnvoyee; }, 'n'), K('Reçu', function (r) { return r.qteRecue; }, 'n'), K('Chez l\'atelier', function (r) { return r.qteChez; }, 'n'), K('Traité', function (r) { return r.taux; }, 'p'), K('Retours en retard', function (r) { return r.nbRetard; }, 'n')];
  var total = function (I, vides) { return vides.concat([f.n(I.nbArticles), f.n(I.nbSuivis), f.n(I.qteAEnvoyer), f.n(I.qteEnvoyee), f.n(I.qteRecue), f.n(I.qteChez), f.p(I.taux), f.n(I.nbRetard)]); };
  var chiffres = function (I) { return { t: 'chiffres', items: [['Articles suivis', f.n0(I.nbSuivis)], ['À envoyer', f.n0(I.qteAEnvoyer)], ['Envoyé', f.n0(I.qteEnvoyee)], ['Reçu', f.n0(I.qteRecue)], ['Chez l\'atelier', f.n0(I.qteChez)], ['Retours en retard', f.n0(I.nbRetard)]] }; };
  var suivis = function (A) { return A.filter(function (a) { return a.concerne; }); }, som = function (l, fn) { return C.arrondi(l.reduce(function (n, x) { return n + (fn(x) || 0); }, 0), 3); };
  var ouverts = function (F) { return App.filtrerOps(App.etat.M.envois, 'dateEnvoi', F).filter(function (o) { return !o.suivi.complet; }).sort(function (a, b) { return (a.datePrevue || '9').localeCompare(b.datePrevue || '9'); }); };
  var colsAttente = function () { return [col.bci, col.of, col.article, App.colTexte('Traitement', 'traitement'), App.colTexte('Atelier', 'sousTraitant'), App.colDate("Date d'envoi", 'dateEnvoi'), App.colDate('Retour prévu', 'datePrevue'), col.attendu('Envoyé', 'qte'), col.recu, col.aRecevoir, K('Retard (j)', function (o) { return o.suivi.joursRetard || null; }, 'n'), col.etat]; };
  var listeEnvois = function (titre, l) { return [{ t: 'chiffres', items: [['Envois', f.n0(l.length)], ['Pièces envoyées', f.n0(som(l, function (o) { return C.nombre(o.qte); }))], ['Déjà reçues', f.n0(som(l, function (o) { return o.suivi.qteRecue; }))], ['À récupérer', f.n0(som(l, function (o) { return o.suivi.qteRestante; }))]] },
    App.bloc(titre, colsAttente(), l, ['Total', '', '', '', '', '', '', f.n(som(l, function (o) { return C.nombre(o.qte); })), f.n(som(l, function (o) { return o.suivi.qteRecue; })), f.n(som(l, function (o) { return o.suivi.qteRestante; })), '', ''])]; };

  var RAPPORTS = {
    'a-envoyer': { t: 'À envoyer', d: 'Articles à zinguer ou à galvaniser qui ne sont pas encore partis, par date exigée', fn: function (A) { var l = A.filter(function (a) { return a.qteAEnvoyer > 0; }).sort(function (a, b) { return (a.dateExigee || '9').localeCompare(b.dateExigee || '9'); }); return [{ t: 'chiffres', items: [['Articles', f.n0(l.length)], ['Pièces à envoyer', f.n0(som(l, function (a) { return a.qteAEnvoyer; }))]] }, App.bloc('Articles à envoyer', [col.bci, col.client, col.of, col.article, col.couleur, col.qte, col.envoyee, col.aEnvoyer, col.exigee, col.statut], l, ['Total', '', '', '', '', '', '', f.n(som(l, function (a) { return a.qteAEnvoyer; })), '', ''])]; } },
    attente: { t: 'En attente de retour', d: 'Envois dont une partie au moins n\'est pas revenue', droit: 'traitement', dates: 'Envoi', fn: function (A, F) { return listeEnvois('Envois en attente de retour', ouverts(F)); } },
    retards: { t: 'Retours en retard', d: 'Envois dont la date prévue de retour est dépassée', droit: 'traitement', dates: 'Envoi', fn: function (A, F) { return listeEnvois('Retours en retard', ouverts(F).filter(function (o) { return o.suivi.etat === 'EN_RETARD'; })); } },
    affaires: { t: 'Par affaire', d: 'Quantités à envoyer, envoyées et reçues pour chaque BCI concerné par le zingage ou la galva', fn: function (A) { A = suivis(A); var g = App.grouperArticles(A, function (a) { return a.bci || '(sans BCI)'; }).sort(function (a, b) { return !!b.nbSuivis - !!a.nbSuivis || b.groupe.localeCompare(a.groupe, 'fr', { numeric: true }); }), I = C.indicateurs(A); return [chiffres(I), App.bloc('Affaires', [colG('BCI-Destination'), K('Client', function (r) { return r.articles[0].client; })].concat(colsPerf), g, total(I, ['Total', '']))]; } },
    clients: { t: 'Par client', d: 'Quantités à envoyer, envoyées et reçues par client', fn: function (A) { A = suivis(A); var I = C.indicateurs(A), g = App.grouperArticles(A, function (a) { return a.client || '(non identifié)'; }).sort(function (a, b) { return b.nbSuivis - a.nbSuivis || b.nbArticles - a.nbArticles; }); return [chiffres(I), App.bloc('Clients', [colG('Client'), K('Affaires', function (r) { return Object.keys(r.articles.reduce(function (o, a) { o[C.sansAccent(a.bci)] = 1; return o; }, {})).length; }, 'n')].concat(colsPerf), g, total(I, ['Total', '']))]; } },
    ateliers: { t: 'Par atelier', d: 'Volume, délai moyen et retards de chaque atelier de traitement', droit: 'traitement', dates: 'Envoi', fn: function (A, F) {
      var g = {}, ordre = [], E = App.filtrerOps(App.etat.M.envois, 'dateEnvoi', F);
      E.forEach(function (o) { var k = o.sousTraitant || '(atelier non précisé)'; if (!g[k]) { g[k] = []; ordre.push(k); } g[k].push(o); });
      var l = ordre.map(function (k) { var x = g[k], fini = x.filter(function (o) { return o.suivi.complet; }), jug = fini.filter(function (o) { return o.datePrevue; }); return { groupe: k, n: x.length, q: som(x, function (o) { return C.nombre(o.qte); }), kg: som(x, function (o) { return C.nombre(o.poids); }), r: som(x, function (o) { return o.suivi.qteRestante; }), d: fini.length ? C.arrondi(fini.reduce(function (s, o) { return s + C.ecartJours(o.dateEnvoi, o.suivi.dateFin); }, 0) / fini.length, 1) : null, p: jug.length ? jug.filter(function (o) { return o.suivi.etat === 'RECU'; }).length / jug.length : null, t: x.filter(function (o) { return o.suivi.etat === 'EN_RETARD'; }).length }; }).sort(function (a, b) { return b.kg - a.kg; });
      return [{ t: 'chiffres', items: [['Ateliers', f.n0(l.length)], ['Envois', f.n0(E.length)], ['Poids envoyé', f.kg(som(l, function (x) { return x.kg; }))], ['Pièces à récupérer', f.n0(som(l, function (x) { return x.r; }))]] },
        App.bloc('Ateliers', [colG('Atelier'), K('Envois', function (r) { return r.n; }, 'n'), K('Pièces envoyées', function (r) { return r.q; }, 'n'), K('Poids envoyé', function (r) { return r.kg; }, 'kg'), K('À récupérer', function (r) { return r.r; }, 'n'), K('Délai moyen (j)', function (r) { return r.d; }, 'n'), K('Revenus à temps', function (r) { return r.p; }, 'p'), K('En retard', function (r) { return r.t; }, 'n')], l)]; } },
    traitement: { t: 'Coûts zingage / galva', d: 'Poids et coûts par affaire, OF et article', droit: 'traitement', dates: 'Opération', fn: function (A, F) {
      var M = App.etat.M, J = App.filtrerOps(App.journalTraitement(M.envois, M.receptionsTrt), 'date', F), t = C.resumeTraitement(J.filter(function (o) { return o.type === 'Envoi'; }), J.filter(function (o) { return o.type !== 'Envoi'; })), G = App.groupesCouts(J), c = App.peut('couts');
      return [{ t: 'chiffres', items: [['Poids envoyé', f.kg(t.poidsEnvoye)], ['Poids reçu', f.kg(t.poidsRecu)], ['Écart de poids', t.nbReceptions ? f.kg(t.ecartPoids) : '—']].concat(c ? [['Coût des envois', f.dt(t.coutEnvois)], ['Coût des réceptions', f.dt(t.coutReceptions)], ['Coût total', f.dt(t.coutTotal)]] : []) }].concat(['traitement', 'mois', 'bci', 'of', 'article'].map(function (k) { return App.bloc(G[k].t, App.colsCouts(G[k].cols, k === 'mois'), G[k].l); })); } }
  };

  App.pages.rapports = {
    titre: 'Rapports', module: 'rapports', ic: 'rapports',
    rendre: function (z, args) {
      var ids = Object.keys(RAPPORTS).filter(function (k) { return !RAPPORTS[k].droit || App.peut(RAPPORTS[k].droit); }), id = ids.indexOf(args[0]) >= 0 ? args[0] : ids[0], R = RAPPORTS[id], doc;
      z.innerHTML = App.entete({ titre: 'Rapports', sous: e(R.d), actions: App.boutonsDoc });
      z.appendChild(App.segments(ids.map(function (k) { return { id: k, t: RAPPORTS[k].t }; }), id, function (k) { App.aller('#/rapports/' + k); }, 'Rapports'));
      var bar = App.barreFiltres({ sans: ['statut'], dates: R.dates, surChangement: maj }), res = App.el('<div class="pile"></div>'); z.appendChild(bar); z.appendChild(res); maj();
      function maj() {
        var F = bar.f(), crit = [F.bci && 'BCI ' + F.bci, F.client, F.du && 'du ' + f.d(F.du), F.au && 'au ' + f.d(F.au)].filter(Boolean).join(', ');
        doc = { titre: R.t.indexOf('Par ') === 0 ? 'Rapport ' + R.t.toLowerCase() : R.t, sousTitre: 'Situation au ' + f.d(App.etat.jour) + (crit ? ' - ' + crit : ''), fichier: 'Rapport ' + R.t, paysage: true, blocs: R.fn(App.filtrer(App.etat.M.articles, F), F) };
        res.innerHTML = '';
        doc.blocs.forEach(function (b, i) {
          if (b.t === 'chiffres') res.appendChild(App.el(App.bandeau(b.items.map(function (x) { return { l: x[0], v: e(x[1]) }; }))));
          else res.appendChild(App.section(b.titre, App.table({ nom: b.titre, memo: 'rapport' + id + i, colonnes: b.ecran.colonnes, lignes: b.ecran.lignes, parPage: 25, total: b.total && b.lignes.length ? function () { return b.total.map(e); } : null })));
        });
      }
      App.brancherDoc(App.$('.page-tete', z), function () { return doc; });
    }
  };

  /* ---------- Échéances ---------- */
  var ECHEANCE = K('Échéance', function (a) { return a.joursRestants; }, '', {
    txt: function (a) { var n = a.joursRestants; return n < 0 ? 'Dépassée de ' + -n + ' j' : n === 0 ? "Aujourd'hui" : n === 1 ? 'Demain' : 'Dans ' + n + ' jours'; },
    h: function (a) { return App.badge({ libelle: ECHEANCE.txt(a), ton: a.joursRestants < 0 ? 'danger' : a.joursRestants < 3 ? 'alerte' : 'neutre' }); }
  });
  App.pages.echeances = {
    titre: 'Échéances', module: 'controle', ic: 'echeances',
    rendre: function (z, args, V) {
      var M = App.etat.M, N = C.CATEGORIES, cats = Object.keys(N), res = App.el('<div class="pile"></div>');
      z.innerHTML = App.entete({ titre: 'Échéances', sous: 'Articles non exportés dont la date exigée approche ou est dépassée.' }); z.appendChild(res);
      V.quand = V.quand || 'A_VENIR'; V.cat = V.cat || 'TOUTES'; maj();
      function maj() {
        var de = function (q) { return M.articles.filter(function (a) { return a.echeance === q; }); }, T = de(V.quand), avenir = V.quand === 'A_VENIR';
        var dans = function (k) { return function (a) { return k === 'TOUTES' || a.categorie === k; }; }, L = T.filter(dans(V.cat));
        var ligne = function (k, t, s) { return '<button type="button" data-k="' + k + '" aria-current="' + (k === V.cat) + '"><span>' + t + '<small>' + s + '</small></span><b>' + f.n0(T.filter(dans(k)).length) + '</b></button>'; };
        res.innerHTML = '';
        res.appendChild(App.segments([{ id: 'A_VENIR', t: 'Date proche', n: de('A_VENIR').length }, { id: 'DEPASSEE', t: 'Date dépassée', n: de('DEPASSEE').length }], V.quand, function (id) { V.quand = id; maj(); }));
        var d = App.el('<div class="deux"><nav class="liste-ctl" aria-label="Traitement">' + ligne('TOUTES', 'Tous les articles', avenir ? 'chacun selon son délai' : 'non exportés') +
          cats.map(function (k) { return ligne(k, N[k].libelle, avenir ? 'à partir de ' + f.pl(M.delais[k], 'jour') + ' avant' : 'non exportés'); }).join('') + '</nav></div>');
        d.firstElementChild.addEventListener('click', function (ev) { var b = ev.target.closest('[data-k]'); if (b) { V.cat = b.dataset.k; maj(); } });
        var nom = (avenir ? 'Date proche' : 'Date dépassée') + (V.cat === 'TOUTES' ? '' : ' ' + N[V.cat].libelle);
        d.appendChild(App.table({ nom: nom, memo: 'ech' + V.quand + V.cat, export: 'Echeances ' + nom, unite: 'article', lignes: L, tri: { t: 'Date exigée', sens: avenir ? 1 : -1 }, vide: avenir ? prochaine(dans(V.cat)) : App.vide('Aucune date dépassée', 'Aucun article non exporté n\'a dépassé sa date exigée.'),
          clic: function (a) { App.aller(App.urlArticle(a)); }, colonnes: [col.image, ECHEANCE, col.exigee, col.bci, col.of, col.article, col.couleur, col.qte].concat(V.cat === 'BRUT' || V.cat === 'AUTRE' ? [] : [K('Suivi', function (a) { return a.suivi ? C.STATUTS[a.statut].libelle : ''; }, '', { h: function (a) { return a.suivi ? App.badgeStatut(a) : '—'; } })]) }));
        res.appendChild(d);
      }
      /** Rien à afficher aujourd'hui : dire quand le prochain article apparaîtra. */
      function prochaine(garder) {
        var p = M.articles.filter(function (a) { return a.joursRestants >= 0 && a.joursRestants !== null && !a.echeance && garder(a); }).map(function (a) { return C.ajouterJours(a.dateExigee, -M.delais[a.categorie]); }).sort()[0];
        return App.vide('Aucune date proche', p ? 'Le prochain article apparaîtra ici le ' + f.d(p) + '.' : 'Aucun article non exporté n\'a de date exigée à venir.');
      }
    }
  };

  /* ---------- Historique ---------- */
  App.pages.historique = {
    titre: 'Historique', module: 'historique', ic: 'historique',
    rendre: function (z, args, V) {
      z.innerHTML = App.entete({ titre: 'Historique', sous: 'Qui a fait quoi, et quand. Aucune ligne n\'est modifiée ni supprimée.' });
      var bar = App.el('<form class="filtres" onsubmit="return false"><label class="champ c-texte"><span>Rechercher dans les 1 000 derniers événements</span><input type="search" name="q" value="' + e(V.q || '') + '" placeholder="OF, article, utilisateur…"></label></form>'), res = App.el('<div class="pile"></div>');
      z.appendChild(bar); z.appendChild(res);
      function montrer() { var q = C.sansAccent(V.q || '').split(' ').filter(Boolean); res.innerHTML = ''; res.appendChild(App.table({ nom: 'Historique', memo: 'historique', export: 'Historique', unite: 'événement', colonnes: App.colsHistorique, actions: { detail: App.detailHistorique }, lignes: V.l.filter(function (l) { var t = C.sansAccent([l.utilisateur, l.action, l.objet, l.bci, l.of, l.resume].join(' ')); return q.every(function (m) { return t.indexOf(m) >= 0; }); }) })); }
      bar.addEventListener('input', App.attendre(function () { V.q = bar.q.value; if (V.l) montrer(); }, 200));
      if (V.l) montrer(); else res.innerHTML = '<p class="doux">Chargement…</p>';
      App.api('historique', { max: 1000 }).then(function (r) { V.l = r.lignes; if (res.isConnected) montrer(); }).catch(App.erreur);
    }
  };
})();


/* ==========================================================================
 * 14_page_admin.js
 * ========================================================================== */
/** Administration : utilisateurs, droits, clients, paramètres, images, diagnostic. */
(function () {
  'use strict';
  var e = App.e, f = App.f, K = App.colonne;

  /** Petit formulaire générique. champs : [{ n, l, type, valeur, options, aide }] ; envoyer(valeurs) → Promise. */
  App.formulaire = function (o) {
    var d = App.fenetre({ titre: o.titre, classe: 'petite formulaire', corps: '<form id="f-gen" novalidate>' + (o.intro ? '<p class="doux">' + e(o.intro) + '</p>' : '') + o.champs.map(function (c) {
      return '<div class="champ" data-champ="' + c.n + '"><label for="g-' + c.n + '">' + e(c.l) + '</label>' + (c.options ? '<select id="g-' + c.n + '" name="' + c.n + '">' + c.options.map(function (x) { return '<option value="' + e(x[0]) + '"' + (x[0] === c.valeur ? ' selected' : '') + '>' + e(x[1]) + '</option>'; }).join('') + '</select>' : '<input id="g-' + c.n + '" name="' + c.n + '" type="' + (c.type || 'text') + '" value="' + e(c.valeur || '') + '" autocomplete="' + (c.auto || 'off') + '">') + (c.aide ? '<small class="aide">' + e(c.aide) + '</small>' : '') + '<small class="err" role="alert"></small></div>';
    }).join('') + '<p class="err-gen" role="alert" hidden></p></form>', pied: '<button type="button" class="b" data-fermer>Annuler</button><button type="submit" form="f-gen" class="b b-p">' + e(o.oui || 'Enregistrer') + '</button>' });
    App.$('form', d).addEventListener('submit', function (ev) {
      ev.preventDefault(); var v = {}, b = App.$('[type=submit]', d), g = App.$('.err-gen', d); o.champs.forEach(function (c) { v[c.n] = ev.target.elements[c.n].value; });
      b.disabled = true; g.hidden = true; App.$$('.err', d).forEach(function (x) { x.textContent = ''; });
      o.envoyer(v).then(function (r) { d.fermer(); if (o.apres) o.apres(r); }, function (x) { b.disabled = false; Object.keys(x.details || {}).forEach(function (k) { var z = App.$('[data-champ="' + k + '"] .err', d); if (z) z.textContent = x.details[k]; }); g.hidden = false; g.textContent = x.message; });
    });
    return d;
  };

  var ONGLETS = [{ id: 'utilisateurs', t: 'Utilisateurs' }, { id: 'droits', t: 'Droits par rôle' }, { id: 'clients', t: 'Clients' }, { id: 'parametres', t: 'Paramètres' }, { id: 'images', t: 'Images' }, { id: 'diagnostic', t: 'Lecture de DONNE' }];
  App.pages.administration = {
    titre: 'Administration', module: 'administration', ic: 'administration',
    rendre: function (z, args, V) {
      var id = ONGLETS.some(function (o) { return o.id === args[0]; }) ? args[0] : 'utilisateurs';
      z.innerHTML = App.entete({ titre: 'Administration' });
      z.appendChild(App.segments(ONGLETS, id, function (k) { App.aller('#/administration/' + k); }));
      var p = App.el('<div class="pile"><p class="doux">Chargement…</p></div>'); z.appendChild(p); VUES[id](p, V);
    }
  };
  var VUES = {
    utilisateurs: function (p) {
      App.api('utilisateurs').then(function (r) {
        if (!p.isConnected) return; p.innerHTML = '';
        var fiche = function (u) {
          App.formulaire({ titre: u ? 'Modifier ' + u.nom : 'Nouvel utilisateur', champs: [{ n: 'nom', l: 'Nom', valeur: u && u.nom }, { n: 'email', l: 'Adresse e-mail', type: 'email', valeur: u && u.email }, { n: 'role', l: 'Rôle', valeur: u ? u.role : 'CONSULTATION', options: Object.keys(Schema.ROLES).map(function (k) { return [k, Schema.ROLES[k]]; }) },
            { n: 'motDePasse', l: u ? 'Nouveau mot de passe' : 'Mot de passe', type: 'password', auto: 'new-password', aide: u ? 'Laissez vide pour ne pas le changer.' : '8 caractères minimum. L\'utilisateur pourra le changer.' }].concat(u ? [{ n: 'actif', l: 'Accès', valeur: u.actif, options: [['OUI', 'Actif'], ['NON', 'Désactivé']] }] : []),
            envoyer: function (v) { if (u) v.id = u.id; return App.api('enregistrerUtilisateur', v); }, apres: function () { App.notifier('Utilisateur enregistré.'); App.rendre(); } });
        };
        var s = App.section('Utilisateurs', App.table({ nom: 'Utilisateurs', lignes: r.utilisateurs, unite: 'utilisateur', actions: { modifier: fiche }, colonnes: [App.colTexte('Nom', 'nom'), App.colTexte('Adresse e-mail', 'email'), K('Rôle', function (u) { return Schema.ROLES[u.role]; }), K('Accès', function (u) { return u.actif === 'OUI' ? 'Actif' : 'Désactivé'; }, '', { h: function (u) { return App.badge(u.actif === 'OUI' ? { libelle: 'Actif', ton: 'succes' } : { libelle: 'Désactivé', ton: 'neutre' }); } }), App.colDate('Créé le', 'creeLe'), { t: '', x: 'col-act', h: function () { return App.peut('administration', 'M') ? '<button type="button" class="b b-s" data-act="modifier">Modifier</button>' : ''; } }] }), App.bouton('administration', 'A', 'Nouvel utilisateur', 'data-nouveau', 'b-p'));
        s.addEventListener('click', function (ev) { if (ev.target.closest('[data-nouveau]')) fiche(null); }); p.appendChild(s);
      }).catch(App.erreur);
    },
    droits: function (p, V) {
      V.role = V.role || 'LOGISTIQUE'; p.innerHTML = '';
      var perso = (App.etat.ref.droits || {})[V.role] || {}, base = Schema.DROITS_DEFAUT[V.role], D = [['V', 'Consulter'], ['A', 'Ajouter'], ['M', 'Modifier'], ['S', 'Annuler']], SANS = { tableau: 1, affaires: 1, rapports: 1, controle: 1, historique: 1 };
      p.appendChild(App.segments(['LOGISTIQUE', 'PRODUCTION', 'CONSULTATION'].map(function (r) { return { id: r, t: Schema.ROLES[r] }; }), V.role, function (r) { V.role = r; VUES.droits(p, V); }, 'Rôles'));
      var s = App.el('<section class="section"><p class="resume">L\'administrateur a toujours tous les droits. Les changements s\'appliquent dès la prochaine action de l\'utilisateur.</p><div class="defile"><table class="droits"><thead><tr><th>Module</th>' + D.map(function (x) { return '<th class="al-c">' + x[1] + '</th>'; }).join('') + '</tr></thead><tbody>' +
        Object.keys(Schema.MODULES).filter(function (m) { return m !== 'administration'; }).map(function (m) { var v = perso[m] !== undefined ? perso[m] : base[m] || ''; return '<tr><td data-l="Module"><b>' + e(Schema.MODULES[m]) + '</b></td>' + D.map(function (x) { return '<td class="al-c" data-l="' + x[1] + '">' + (x[0] !== 'V' && SANS[m] ? '' : '<input type="checkbox" data-m="' + m + '" data-d="' + x[0] + '"' + (v.indexOf(x[0]) >= 0 ? ' checked' : '') + ' aria-label="' + e(Schema.MODULES[m] + ' : ' + x[1]) + '">') + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div><div class="pied-form"><button type="button" class="b b-p">Enregistrer les droits</button></div></section>');
      s.addEventListener('change', function (ev) { var c = ev.target, l = App.$$('[data-m="' + c.dataset.m + '"]', s); if (c.dataset.d !== 'V' && c.checked) l[0].checked = true; if (c.dataset.d === 'V' && !c.checked) l.forEach(function (x) { x.checked = false; }); });
      App.$('.b-p', s).onclick = function () { var d = {}; Object.keys(Schema.MODULES).forEach(function (m) { d[m] = App.$$('[data-m="' + m + '"]:checked', s).map(function (x) { return x.dataset.d; }).join(''); }); this.disabled = true; App.enregistrer('enregistrerDroits', { role: V.role, droits: d }).then(function () { App.notifier('Droits enregistrés : ' + Schema.ROLES[V.role] + '.'); }, App.erreur).then(App.rendre); };
      p.appendChild(s);
    },
    clients: function (p) {
      p.innerHTML = ''; var n = App.grouperArticles(App.etat.M.articles, function (a) { return a.codeClient; }).reduce(function (o, g) { o[g.groupe] = g.nbArticles; return o; }, {}), L = App.etat.ref.clients.filter(function (c) { return c.statut !== 'ANNULE'; });
      var s = App.section('Clients', App.table({ nom: 'Clients', lignes: L, parPage: 100, unite: 'client', export: 'Clients', tri: { i: 0, sens: 1 }, actions: App.actionsStd('CLIENTS'), colonnes: [App.colTexte('Code dans le BCI', 'code', 'col-code'), App.colTexte('Nom', 'nom'), K('Articles', function (c) { return n[Calculs.normaliserCodeClient(c.code)] || 0; }, 'n'), App.colActions('CLIENTS')] }), App.bouton('administration', 'A', 'Ajouter un client', 'data-nouveau', 'b-p'));
      s.insertBefore(App.el('<p class="resume">Le client est déduit de la deuxième partie du BCI : 25-<b>02</b>-065 correspond au code 02.</p>'), s.children[1]);
      s.addEventListener('click', function (ev) { if (ev.target.closest('[data-nouveau]')) App.saisir('CLIENTS'); }); p.appendChild(s);
    },
    parametres: function (p) {
      p.innerHTML = '';
      Schema.PARAMETRES_DEFAUT.forEach(function (d) {
        var v = String(App.etat.ref.parametres[d[0]] === undefined ? d[1] : App.etat.ref.parametres[d[0]]), titre = 'Échéances : ' + Object.keys(Calculs.CATEGORIES).map(function (k) { return Calculs.CATEGORIES[k]; }).filter(function (c) { return c.cle === d[0]; })[0].libelle;
        var s = App.el('<form class="reglage"><div><h3>' + e(titre) + '</h3><p>' + e(d[2]) + '</p></div><div class="saisie">' + ('<input name="v" type="number" min="0" max="90" value="' + e(v) + '" aria-label="' + e(titre) + '"><span>jours</span>') + '<button type="submit" class="b">Enregistrer</button></div></form>');
        s.onsubmit = function (ev) { ev.preventDefault(); App.enregistrer('enregistrerParametre', { cle: d[0], valeur: s.v.value }).then(function () { App.notifier('Paramètre enregistré.'); }, App.erreur); };
        p.appendChild(s);
      });
    },
    images: function (p) {
      var t;
      function voir(i) {
        if (!p.isConnected) return; var n = App.etat.M.articles.filter(function (a) { return App.images.reference(a.cle); }).length, pc = i.total ? i.traite / i.total : 0;
        p.innerHTML = ''; var s = App.section('Images des articles', '<p class="resume">Les liens Google Drive de la colonne Perspective s\'affichent directement. Seules les images posées dans les cellules sont copiées dans un dossier Drive privé. DONNE n\'est jamais modifiée.</p>' +
          App.paires([['Colonne lue dans DONNE', e(i.colonne)], ['Articles avec image', f.n0(n)], ['Articles sans image', f.n0(App.etat.M.articles.length - n)], ['Liens Google Drive', f.n0(i.liens)], ['Images posées dans les cellules', f.n0(i.aCopier)], ['Dernière copie', i.fin ? f.dh(i.fin) : '—'], ['Copies en erreur', f.n0(i.erreurs)]]) +
          (i.nonReconnues ? '<p class="note t-alerte">' + App.ic('alertes', 16) + '<span>' + f.pl(i.nonReconnues, 'cellule') + ' de la colonne Perspective sans lien reconnu. Lignes de DONNE : ' + i.lignes.join(', ') + (i.nonReconnues > i.lignes.length ? '…' : '') + '. Collez-y l\'adresse complète du fichier Drive.</span></p>' : '') + (i.enCours ? '<div class="fiche-av"><div>' + App.jauge(i.total ? pc : 0, 'info') + '</div><span>' + (i.total ? f.n0(i.traite) + ' / ' + f.n0(i.total) : 'Démarrage…') + '</span></div>' : '') + (i.message ? '<p class="note t-alerte">' + App.ic('alertes', 16) + '<span>' + e(i.message) + '</span></p>' : ''),
          i.enCours || !i.aCopier ? '' : App.bouton('administration', 'M', 'Copier les nouvelles images', 'data-sync="0"', 'b-p', 'actualiser') + App.bouton('administration', 'M', 'Tout revérifier', 'data-sync="1"', '', 'image'));
        s.addEventListener('click', function (ev) { var b = ev.target.closest('[data-sync]'); if (b) { b.disabled = true; App.api('synchroniserImages', { complet: b.dataset.sync === '1' }).then(voir, App.erreur); } }); p.appendChild(s);
        clearTimeout(t); if (i.enCours) t = setTimeout(function () { if (p.isConnected) lire(); }, 8000);
      }
      function lire() { App.api('etatImages').then(function (i) { if (!i.enCours && p.isConnected && t) App.charger().catch(App.erreur); voir(i); }).catch(App.erreur); }
      lire();
    },
    diagnostic: function (p) {
      App.api('diagnostic').then(function (d) {
        if (!p.isConnected) return; p.innerHTML = '';
        p.appendChild(App.section('Colonnes reconnues dans ' + d.feuille, App.table({ nom: 'Colonnes', lignes: d.correspondance, parPage: 20, unite: 'colonne', colonnes: [K('Colonne', function (c) { return c.colonne; }, '', { x: 'col-code' }), K('En-tête lu', function (c) { return c.entete; }), K('Utilisé pour', function (c) { return c.champ; }), K('État', function (c) { return c.colonne ? 'Reconnue' : 'Introuvable'; }, '', { h: function (c) { return App.badge(c.colonne ? { libelle: 'Reconnue', ton: 'succes' } : { libelle: 'Introuvable', ton: 'danger' }); } })] })));
        p.appendChild(App.el('<div>' + App.paires([['Lignes', f.n0(d.lignes)], ['Ligne d\'en-têtes', d.ligneEntete], ['Fuseau du classeur', e(d.fuseauClasseur)], ['Fuseau du script', e(d.fuseauScript)], ['Version du serveur', e(d.version)], ['Version de l\'interface', App.version]]) + (d.ecarts.length ? '<p class="note t-alerte">' + App.ic('alertes', 16) + '<span>' + d.ecarts.map(e).join(' ; ') + '</span></p>' : '') + '</div>'));
      }).catch(App.erreur);
    }
  };
})();


/* ==========================================================================
 * 99_application.js
 * ========================================================================== */
/** Démarrage, connexion, navigation, recherche globale. */
(function () {
  'use strict';
  var e = App.e, f = App.f, C = Calculs, route = '', installer = null, connues = null;
  var MENU = [[null, ['tableau']], ['Suivi', ['traitement', 'affaires', 'articles', 'receptions', 'sous-traitance']], ['Pilotage', ['alertes', 'echeances', 'rapports', 'historique']], [null, ['administration']]];
  App.vues = {};

  /* ---------- Navigation ---------- */
  App.aller = function (h) {
    if (!App.integre) { if (location.hash === h) App.rendre(); else location.hash = h; return; }
    try { google.script.history.push(null, null, h.slice(1)); } catch (x) { /* historique indisponible */ }
    naviguer(h);
  };
  function naviguer(h) {
    var page = App.$('#page'); route = h || '#/tableau';
    document.body.classList.remove('menu-ouvert'); App.cacherBulle && App.cacherBulle();
    if (!App.etat.M) return;
    App.rendre(); page.scrollTop = 0; window.scrollTo(0, 0); page.focus({ preventScroll: true });
  }
  function ecouterRoutes() {
    if (App.integre) {
      try { google.script.history.setChangeHandler(function (ev) { naviguer('#' + (ev.location.hash || '/tableau')); }); google.script.url.getLocation(function (l) { if (l.hash) naviguer('#' + l.hash); }); } catch (x) { /* navigation interne seule */ }
      // Dans l'iframe de Google, un lien « #/… » ne doit jamais changer l'adresse du cadre.
      document.addEventListener('click', function (ev) { var a = ev.target.closest('a[href^="#/"]'); if (a && !ev.defaultPrevented) { ev.preventDefault(); App.aller(a.getAttribute('href')); } });
    } else { route = location.hash; window.addEventListener('hashchange', function () { naviguer(location.hash); }); }
  }

  App.rendre = function () {
    var z = App.$('#page'), p = (route || '#/tableau').slice(2).split('/').map(function (x) { try { return decodeURIComponent(x); } catch (er) { return x; } }), nom = App.pages[p[0]] ? p[0] : 'tableau', P = App.pages[nom];
    if (!App.peut(P.module)) { nom = Object.keys(App.pages).filter(function (k) { return App.pages[k].ic && App.peut(App.pages[k].module); })[0]; P = App.pages[nom]; p = [nom]; }
    if (!P) { z.innerHTML = App.vide('Aucun accès', 'Votre profil ne donne accès à aucun module. Contactez un administrateur.'); return; }
    // Une actualisation en arrière-plan ne doit ni déplacer la page ni couper une saisie.
    var act = document.activeElement, champ = z.contains(act) && act.name, sel = champ && act.type !== 'date' && act.selectionStart, y = window.scrollY, dx = App.$$('.defile', z).map(function (d) { return d.scrollLeft; });
    var page = App.el('<div class="page p-' + nom + '"></div>');
    z.innerHTML = ''; z.appendChild(page);
    try { P.rendre(page, p.slice(1), App.vues[nom] = App.vues[nom] || {}); }
    catch (x) { console.error(x); page.innerHTML = App.vide('Cette page n\'a pas pu s\'afficher', x.message, '<a class="b" href="#/tableau">Tableau de bord</a>'); }
    if (App.etat.versionCode !== App.version && App.peut('administration')) page.insertBefore(App.el('<p class="note t-alerte maj">' + App.ic('alertes', 16) + '<span>Mise à jour incomplète : serveur ' + (App.etat.versionCode ? 'version ' + e(App.etat.versionCode) : 'plus ancien que la 2.0.0') + ', interface version ' + App.version + '. ' + (App.integre ? 'Remplacez Code.gs et Index.html, puis publiez une nouvelle version du déploiement.' : 'Remplacez les fichiers GitHub et Code.gs par ceux de la même livraison, puis publiez une nouvelle version du déploiement.') + '</span></p>'), page.firstChild);
    if (champ) { var c = App.$('[name="' + champ + '"]', z); if (c) { c.focus(); try { c.setSelectionRange(sel, sel); } catch (x) { /* type sans sélection */ } } }
    App.$$('.defile', z).forEach(function (d, i) { if (dx[i]) d.scrollLeft = dx[i]; }); window.scrollTo(0, y);
    App.images.activer(z); menu(P.parent || nom); document.title = P.titre + ' · Gestion Logistique MMI';
  };

  function menu(actif) {
    var M = App.etat.M, urgentes = M.alertes.filter(function (a) { return a.gravite === 3; }).length, proches = M.articles.filter(function (a) { return a.echeance === 'A_VENIR'; }).length;
    App.$('#menu').innerHTML = MENU.map(function (g) {
      var l = g[1].filter(function (n) { return App.peut(App.pages[n].module); });
      return l.length ? '<div>' + (g[0] ? '<h2>' + g[0] + '</h2>' : '') + l.map(function (n) { var P = App.pages[n]; return '<a href="#/' + n + '"' + (n === actif ? ' aria-current="page"' : '') + '>' + App.ic(P.ic, 19) + '<span>' + e(P.titre) + '</span>' + (n === 'alertes' && urgentes ? '<b title="Alertes urgentes">' + f.n0(urgentes) + '</b>' : n === 'echeances' && proches ? '<b class="calme" title="Dates proches">' + f.n0(proches) + '</b>' : '') + '</a>'; }).join('') + '</div>' : '';
    }).join('');
    var c = App.$('#cloche'); c.hidden = !App.peut('tableau'); c.innerHTML = App.ic('alertes', 20) + (urgentes ? '<b>' + (urgentes > 99 ? '99+' : urgentes) + '</b>' : ''); c.setAttribute('aria-label', f.pl(urgentes, 'alerte urgente', 'alertes urgentes'));
  }

  App.majSync = function (erreur) {
    var s = App.$('#sync'), d = App.etat.sync; if (!s) return;
    s.className = erreur ? 'erreur' : ''; App.$('span', s).textContent = erreur ? 'Hors connexion' : d ? 'À jour à ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) : '';
  };

  /** Prévient quand une nouvelle alerte urgente apparaît pendant l'utilisation. */
  function surveillerAlertes() {
    var id = function (a) { return a.type + a.cle + a.bci + a.article; }, L = App.etat.M.alertes.filter(function (a) { return a.gravite === 3; });
    if (connues) { var n = L.filter(function (a) { return !connues[id(a)]; }); if (n.length) App.notifier(n.length === 1 ? n[0].article + ' : ' + n[0].message.toLowerCase() : f.pl(n.length, 'nouvelle alerte urgente', 'nouvelles alertes urgentes') + '.', 'alerte'); }
    connues = {}; L.forEach(function (a) { connues[id(a)] = 1; });
  }

  /* ---------- Recherche globale ---------- */
  function recherche() {
    var i = App.$('#recherche input'), z = App.$('#resultats'), n = -1;
    function fermer() { z.hidden = true; n = -1; }
    function chercher() {
      var q = C.sansAccent(i.value).split(' ').filter(Boolean), M = App.etat.M; if (!q.length || !M) return fermer();
      var tous = function (t) { return q.every(function (m) { return t.indexOf(m) >= 0; }); };
      var aff = M.affaires.filter(function (a) { return tous(C.sansAccent(a.bci + ' ' + a.client)); }).sort(function (a, b) { return b.bci.localeCompare(a.bci, 'fr', { numeric: true }); });
      var ofs = Object.keys(M.ofs).filter(function (o) { return tous(C.sansAccent(o)); }).sort(function (a, b) { return a.length - b.length || a.localeCompare(b); }), art = App.filtrer(M.articles, { texte: i.value });
      var bloc = function (t, l, max, h) { return l.length ? '<h3>' + t + ' <b>' + f.n0(l.length) + '</b></h3>' + l.slice(0, max).map(h).join('') : ''; };
      z.innerHTML = bloc('Affaires', aff, 5, function (a) { return '<a href="#/affaire/' + encodeURIComponent(a.cle) + '"><b>' + e(a.bci) + '</b><span>' + e(a.client || '—') + '</span>' + App.badgeAffaire(a) + '</a>'; }) +
        bloc('Ordres de fabrication', ofs, 5, function (o) { var l = M.ofs[o]; return '<a href="#/of/' + encodeURIComponent(o) + '"><b>OF ' + e(o) + '</b><span>BCI ' + e(l[0].bci) + ' · ' + (l.length > 1 ? l.length + ' articles' : e(l[0].article)) + '</span></a>'; }) +
        bloc('Articles', art, 6, function (a) { return '<a href="' + App.urlArticle(a) + '"><b>' + e(a.article) + '</b><span>BCI ' + e(a.bci) + (a.of ? ' · OF ' + e(a.of) : '') + '</span>' + App.badgeStatut(a) + '</a>'; }) +
        (art.length > 6 ? '<a class="tout" href="#/articles" data-tout>Voir les ' + f.n0(art.length) + ' articles</a>' : '') || '<p class="rien">Aucun résultat pour « ' + e(i.value) + ' ».</p>';
      z.hidden = false; n = -1;
    }
    i.addEventListener('input', App.attendre(chercher, 120)); i.addEventListener('focus', function () { if (i.value) chercher(); });
    i.addEventListener('keydown', function (ev) {
      var l = App.$$('a', z);
      if (ev.key === 'Escape') { fermer(); i.blur(); }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); n = Math.max(0, Math.min(l.length - 1, n + (ev.key === 'ArrowDown' ? 1 : -1))); l.forEach(function (x, k) { x.classList.toggle('vise', k === n); }); if (l[n]) l[n].scrollIntoView({ block: 'nearest' }); }
      if (ev.key === 'Enter') { ev.preventDefault(); if (z.hidden) chercher(); var c = App.$$('a', z)[Math.max(0, n)]; if (c) c.click(); }
    });
    z.addEventListener('click', function (ev) { var a = ev.target.closest('a'); if (!a) return; if (a.hasAttribute('data-tout')) Object.assign(App.filtres, { texte: i.value, bci: '', client: '', statut: '', du: '', au: '' }); i.value = ''; setTimeout(fermer, 0); i.blur(); });
    document.addEventListener('pointerdown', function (ev) { if (!ev.target.closest('#recherche')) fermer(); });
    document.addEventListener('keydown', function (ev) { if ((ev.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) || ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k')) { if (App.$('dialog[open]')) return; ev.preventDefault(); i.focus(); i.select(); } });
  }

  /* ---------- Compte ---------- */
  function compte() {
    var u = App.etat.utilisateur, d = App.fenetre({ titre: 'Mon compte', classe: 'petite', corps: App.paires([['Nom', e(u.nom)], ['Adresse e-mail', e(u.email)], ['Rôle', e(Schema.ROLES[u.role])], ['Version', App.version]]) + '<div class="colonne">' + (installer ? '<button type="button" class="b" data-c="installer">' + App.ic('installer', 16) + 'Installer l\'application sur cet appareil</button>' : '') + '<button type="button" class="b" data-c="mdp">Changer mon mot de passe</button><button type="button" class="b" data-c="sortie">' + App.ic('sortie', 16) + 'Se déconnecter</button></div>' });
    d.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-c]'); if (!b) return; d.fermer();
      if (b.dataset.c === 'sortie') App.deconnecter();
      if (b.dataset.c === 'installer') { installer.prompt(); installer = null; }
      if (b.dataset.c === 'mdp') App.formulaire({ titre: 'Changer mon mot de passe', champs: [{ n: 'ancien', l: 'Mot de passe actuel', type: 'password', auto: 'current-password' }, { n: 'nouveau', l: 'Nouveau mot de passe', type: 'password', auto: 'new-password', aide: '8 caractères minimum.' }, { n: 'encore', l: 'Nouveau mot de passe, encore une fois', type: 'password', auto: 'new-password' }],
        envoyer: function (v) { if (v.nouveau !== v.encore) return Promise.reject({ message: 'Les deux nouveaux mots de passe sont différents.', details: { encore: 'Différent du précédent.' } }); return App.api('motDePasse', v); }, apres: function (r) { App.stock.ecrire('jeton', r.jeton); App.notifier('Mot de passe changé. Vos autres appareils sont déconnectés.'); } });
    });
  }

  App.deconnecter = function (message) {
    App.stock.ecrire('jeton', null); clearInterval(App._veille); App.cache.vider(); App.images.vider(); App.oublierTables();
    Object.assign(App.etat, { utilisateur: null, donne: null, mvt: null, ref: null, img: { version: '', parCle: {} }, M: null, sync: null }); App.vues = {}; connues = null;
    Object.keys(App.filtres).forEach(function (k) { App.filtres[k] = ''; });
    App.$$('dialog[open]').forEach(function (d) { d.close(); }); App.$('#page').innerHTML = '';
    connexion(message);
  };

  /* ---------- Connexion ---------- */
  function connexion(message) {
    document.body.className = 'hors'; var z = App.$('#connexion'), config = App.integre || App.url();
    z.innerHTML = '<div class="cx-marque">' + App.logo('cx-logo') + '<span>version ' + App.version + '</span></div><form novalidate><h1>Connexion</h1>' +
      (config ? (message ? '<p class="note t-info">' + e(message) + '</p>' : '') + '<label class="champ"><span>Adresse e-mail</span><input name="email" type="email" autocomplete="username" required></label><label class="champ"><span>Mot de passe</span><input name="mdp" type="password" autocomplete="current-password" required></label><p class="err-gen" role="alert" hidden></p><button type="submit" class="b b-p">Se connecter</button><p class="doux">Mot de passe oublié ? Demandez à un administrateur de le réinitialiser.</p>'
        : '<p class="note t-alerte">L\'adresse du serveur n\'est pas encore renseignée. Ouvrez le fichier config.js et collez-y l\'URL de déploiement Apps Script (elle se termine par /exec).</p>') + '</form>';
    var fm = App.$('form', z); if (!config) return; fm.email.focus();
    fm.onsubmit = function (ev) {
      ev.preventDefault(); var g = App.$('.err-gen', fm), b = App.$('button', fm); g.hidden = true;
      if (!fm.email.value.trim() || !fm.mdp.value) { g.hidden = false; g.textContent = 'Saisissez votre adresse e-mail et votre mot de passe.'; return; }
      b.disabled = true; b.classList.add('attente'); b.textContent = 'Connexion…';
      App.api('connexion', { email: fm.email.value, motDePasse: fm.mdp.value }).then(function (r) { App.stock.ecrire('jeton', r.jeton); return ouvrir(); }).catch(function (x) { if (!App.$('button', fm)) return; b.disabled = false; b.classList.remove('attente'); b.textContent = 'Se connecter'; g.hidden = false; g.textContent = x.message; });
    };
  }

  function ouvrir() {
    if (!App.$('#connexion form')) attente('Lecture des données…');
    return App.demarrerDonnees().then(function () {
      document.body.className = 'pret'; App.$('#connexion').innerHTML = '';
      var u = App.etat.utilisateur; App.$('#compte').innerHTML = '<i>' + e(u.nom.split(/\s+/).map(function (m) { return m[0]; }).slice(0, 2).join('').toUpperCase()) + '</i><span><b>' + e(u.nom) + '</b><small>' + e(Schema.ROLES[u.role]) + '</small></span>';
      App.surveiller();
    });
  }
  function attente(t) { document.body.className = 'hors'; App.$('#connexion').innerHTML = '<div class="cx-marque">' + App.logo('cx-logo') + '<span>version ' + App.version + '</span></div><div class="cx-attente"><span class="tour"></span>' + e(t) + '</div>'; }

  App.demarrer = function () {
    App.$('#marque').innerHTML = App.logo('logo-barre') + '<small>version ' + App.version + '</small>'; App.$('#ouvrir-menu').innerHTML = App.ic('menu', 22); App.$('#recherche').insertAdjacentHTML('afterbegin', App.ic('recherche', 18)); App.$('#sync').insertAdjacentHTML('afterbegin', App.ic('actualiser', 17));
    App.surChangement(function () { surveillerAlertes(); App.rendre(); App.majSync(); });
    ecouterRoutes(); recherche();
    App.$('#ouvrir-menu').onclick = function () { document.body.classList.toggle('menu-ouvert'); }; App.$('#voile').onclick = function () { document.body.classList.remove('menu-ouvert'); };
    App.$('#compte').onclick = compte;
    App.$('#sync').onclick = function () { var b = this; b.classList.add('tourne'); App.charger({ forcer: true }).then(function () { App.notifier('Données relues dans Google Sheets.'); }, function (x) { App.majSync(true); App.erreur(x); }).then(function () { b.classList.remove('tourne'); }); };
    window.addEventListener('beforeinstallprompt', function (ev) { ev.preventDefault(); installer = ev; });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && App.etat.utilisateur && App.etat.sync && Date.now() - App.etat.sync > 120000 && !App.occupe) App.charger().catch(function () { App.majSync(true); }); });
    if (!App.stock.lire('jeton')) return connexion();
    tenter();
  };
  function tenter() {
    ouvrir().catch(function (x) {
      if (x.code === 'SESSION') return;
      attente(''); App.$('.cx-attente').innerHTML = '<p>' + e(x.message) + '</p><div><button type="button" class="b b-p">Réessayer</button> <button type="button" class="b">Changer de compte</button></div>';
      var b = App.$$('.cx-attente button'); b[0].onclick = tenter; b[1].onclick = function () { App.deconnecter(); };
    });
  }
  App.demarrer();
})();
