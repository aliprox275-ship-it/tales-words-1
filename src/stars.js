/* Tales & Words — starred vocabulary practice (loaded by the service worker). */
(function () {
  'use strict';

  var STORAGE_KEY = 'tw-starred-words-v1';
  var recordsByKey = new Map();
  var currentPractice = null;
  var practiceIndex = 0;
  var showingAnswer = false;
  var overlay = null;
  var styleAdded = false;
  var refreshTimer = null;

  function normalize(value) {
    return String(value || '').normalize('NFKC').toLocaleLowerCase().replace(/[\u064B-\u065F\u0670]/g, '').replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}' -]/gu, ' ').replace(/\s+/g, ' ').trim();
  }

  function storageRead() {
    try {
      var parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function storageWrite(value) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch (error) { /* storage may be disabled */ }
  }

  function collectBank(source, lang, level) {
    if (!source || typeof source !== 'object') return;
    Object.keys(source).forEach(function (topic) {
      var entries = source[topic];
      if (!Array.isArray(entries)) return;
      entries.forEach(function (entry) {
        if (!Array.isArray(entry) || !entry.length || typeof entry[0] !== 'string') return;
        var word = entry[0].trim();
        var key = lang + '|' + normalize(word);
        if (!word || !normalize(word)) return;
        var old = recordsByKey.get(key) || {};
        recordsByKey.set(key, {
          key: key,
          lang: lang,
          level: level,
          topic: topic,
          word: word,
          meaning: String(entry[1] || old.meaning || ''),
          example: String(entry[2] || old.example || ''),
          exampleAr: String(entry[3] || old.exampleAr || '')
        });
      });
    });
  }

  function refreshRecords() {
    recordsByKey.clear();
    collectBank(window.BANK_DATA && window.BANK_DATA.en, 'en', 'A1');
    collectBank(window.BANK_DATA && window.BANK_DATA.de, 'de', 'A1');
    collectBank(window.BANK_DATA2 && window.BANK_DATA2.en, 'en', 'A2');
    collectBank(window.BANK_DATA2 && window.BANK_DATA2.de, 'de', 'A2');
  }

  function activeLanguage() {
    var de = document.getElementById('bankLangDe');
    if (de && (de.classList.contains('on') || de.getAttribute('aria-pressed') === 'true')) return 'de';
    var en = document.getElementById('bankLangEn');
    if (en && (en.classList.contains('on') || en.getAttribute('aria-pressed') === 'true')) return 'en';
    return 'en';
  }

  function savedStars() { return storageRead(); }

  function setStar(key, type) {
    var saved = savedStars();
    if (type) saved[key] = type;
    else delete saved[key];
    storageWrite(saved);
    refreshBankButtons();
    updateListButton();
  }

  function nextStarType(key) {
    var current = savedStars()[key];
    return current === 'silver' ? 'gold' : current === 'gold' ? null : 'silver';
  }

  function ensureStyles() {
    if (styleAdded) return;
    styleAdded = true;
    var style = document.createElement('style');
    style.textContent = '.tw-star-btn{border:0;background:transparent;color:#9aa0a6;font-size:1.35rem;line-height:1;cursor:pointer;padding:5px 8px;border-radius:10px;vertical-align:middle}.tw-star-btn.tw-silver{color:#8b9298;text-shadow:0 0 1px #343a40}.tw-star-btn.tw-gold{color:#d39a16;text-shadow:0 1px 3px #8a6413}.tw-star-list-open{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;margin:0 0 12px;padding:12px;border:1px solid var(--line,#ddd);border-radius:14px;background:var(--surface,#fff);color:var(--ink,#222);font:inherit;font-weight:700;cursor:pointer}.tw-star-overlay{position:fixed;inset:0;z-index:10020;background:rgba(0,0,0,.58);display:flex;align-items:flex-end;justify-content:center;padding:12px}.tw-star-sheet{width:min(720px,100%);max-height:88dvh;overflow:auto;background:var(--surface,#fff);color:var(--ink,#222);border-radius:22px;padding:18px;box-shadow:0 16px 60px #0005}.tw-star-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}.tw-star-head h2{font-size:1.2rem;margin:0}.tw-star-close,.tw-star-tab,.tw-star-action{border:1px solid var(--line,#ddd);background:var(--surface2,#f4f4f4);color:inherit;border-radius:12px;padding:9px 12px;font:inherit;cursor:pointer}.tw-star-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}.tw-star-tab[aria-pressed=true]{background:var(--accent,#2f5d58);color:white}.tw-star-note{color:var(--muted,#666);font-size:.92rem;margin:8px 0}.tw-star-card{border:1px solid var(--line,#ddd);border-radius:16px;padding:16px;margin:12px 0;text-align:center}.tw-star-word{font-size:1.65rem;font-weight:800;direction:ltr}.tw-star-meaning{font-size:1.15rem;margin-top:8px}.tw-star-example{direction:ltr;margin:10px 0}.tw-star-controls{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin:12px 0}.tw-star-input{width:100%;box-sizing:border-box;padding:12px;border:1px solid var(--line,#bbb);border-radius:12px;background:var(--surface,#fff);color:var(--ink,#222);font:inherit;direction:ltr}.tw-star-result{min-height:1.5em;margin:8px 0;font-weight:700}.tw-star-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 4px;border-bottom:1px solid var(--line,#ddd)}.tw-star-row-main{min-width:0;overflow-wrap:anywhere}.tw-star-badge{font-size:.8rem;color:var(--muted,#666)}.tw-star-empty{text-align:center;padding:22px;color:var(--muted,#666)}.tw-star-actions{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}.tw-star-small{font-size:.92rem}';
    document.head.appendChild(style);
  }

  function getStarForCard(card, lang) {
    var text = normalize(card.innerText || card.textContent || '');
    if (!text) return null;
    var found = null;
    recordsByKey.forEach(function (record) {
      if (record.lang !== lang || !record.word) return;
      var word = normalize(record.word);
      if (!word || word.length < 2) return;
      var match = false;
      var explicit = card.querySelectorAll('[data-word], [class*="word"], [class*="term"]');
      for (var i = 0; i < explicit.length; i++) {
        if (normalize(explicit[i].getAttribute('data-word') || explicit[i].textContent) === word) { match = true; break; }
      }
      if (!match && (' ' + text + ' ').indexOf(' ' + word + ' ') !== -1) match = true;
      if (match && (!found || word.length > normalize(found.word).length)) found = record;
    });
    return found;
  }

  function refreshBankButtons() {
    refreshRecords();
    var grid = document.getElementById('bankGrid');
    if (!grid) return;
    var lang = activeLanguage();
    var saved = savedStars();
    Array.prototype.forEach.call(grid.children, function (card) {
      var record = getStarForCard(card, lang);
      var old = card.querySelector('.tw-star-btn');
      if (!record) { if (old) old.remove(); return; }
      if (!card.style.position) card.style.position = 'relative';
      if (!old) {
        old = document.createElement('button');
        old.type = 'button';
        old.className = 'tw-star-btn';
        old.setAttribute('data-tw-star', record.key);
        old.addEventListener('click', function (event) {
          event.preventDefault();
          event.stopPropagation();
          var key = old.getAttribute('data-tw-star');
          setStar(key, nextStarType(key));
        });
        card.insertBefore(old, card.firstChild);
      }
      var type = saved[record.key];
      old.setAttribute('data-tw-star', record.key);
      old.classList.toggle('tw-silver', type === 'silver');
      old.classList.toggle('tw-gold', type === 'gold');
      old.textContent = type ? '★' : '☆';
      old.setAttribute('aria-label', type === 'silver' ? 'نجمة فضية: بطاقات وكتابة، اضغط للتغيير' : type === 'gold' ? 'نجمة ذهبية: كتابة فقط، اضغط للإزالة' : 'أضف إلى قائمة النجوم');
      old.setAttribute('aria-pressed', type ? 'true' : 'false');
      old.title = type === 'silver' ? 'فضية — بطاقات وكتابة' : type === 'gold' ? 'ذهبية — كتابة فقط' : 'أضف نجمة';
    });
  }

  function ensureListButton() {
    var bank = document.getElementById('view-bank');
    if (!bank || document.getElementById('twStarListOpen')) return;
    var button = document.createElement('button');
    button.id = 'twStarListOpen';
    button.type = 'button';
    button.className = 'tw-star-list-open';
    button.addEventListener('click', openOverlay);
    var heading = bank.querySelector('.sub-title');
    if (heading && heading.parentNode) heading.parentNode.insertBefore(button, heading.nextSibling);
    else bank.insertBefore(button, bank.firstChild);
    updateListButton();
  }

  function updateListButton() {
    var button = document.getElementById('twStarListOpen');
    if (!button) return;
    var count = Object.keys(savedStars()).length;
    button.textContent = '★ قائمة النجوم (' + count + ')';
  }

  function createOverlay() {
    if (overlay) return overlay;
    ensureStyles();
    overlay = document.createElement('div');
    overlay.className = 'tw-star-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'قائمة الكلمات المميزة بالنجوم');
    overlay.addEventListener('click', function (event) { if (event.target === overlay) closeOverlay(); });
    var sheet = document.createElement('div');
    sheet.className = 'tw-star-sheet';
    sheet.innerHTML = '<div class="tw-star-head"><h2>★ قائمة النجوم</h2><button type="button" class="tw-star-close" aria-label="إغلاق">إغلاق</button></div><div class="tw-star-tabs" role="group" aria-label="نوع التدريب"><button class="tw-star-tab" data-mode="cards" type="button">بطاقات</button><button class="tw-star-tab" data-mode="writing" type="button">كتابة</button><button class="tw-star-tab" data-mode="list" type="button">القائمة</button></div><p class="tw-star-note">الفضية: بطاقات وكتابة · الذهبية: كتابة فقط. اضغط النجمة بجانب الكلمة للتبديل بين فضية، ذهبية، وإزالة.</p><div class="tw-star-content"></div>';
    overlay.appendChild(sheet);
    document.body.appendChild(overlay);
    sheet.querySelector('.tw-star-close').addEventListener('click', closeOverlay);
    Array.prototype.forEach.call(sheet.querySelectorAll('[data-mode]'), function (button) {
      button.addEventListener('click', function () { startPractice(button.getAttribute('data-mode')); });
    });
    return overlay;
  }

  function closeOverlay() {
    if (overlay) overlay.hidden = true;
    currentPractice = null;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  }

  function openOverlay() {
    var root = createOverlay();
    root.hidden = false;
    renderList();
  }

  function contentNode() { return createOverlay().querySelector('.tw-star-content'); }

  function starredRecords(type) {
    refreshRecords();
    var saved = savedStars();
    return Object.keys(saved).map(function (key) {
      var record = recordsByKey.get(key);
      return record && (!type || saved[key] === type) ? Object.assign({}, record, { starType: saved[key] }) : null;
    }).filter(Boolean).sort(function (a, b) { return a.word.localeCompare(b.word); });
  }

  function speak(text, lang) {
    if (!window.speechSynthesis || !text) return;
    window.speechSynthesis.cancel();
    var utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang === 'de' ? 'de-DE' : 'en-US';
    utterance.rate = 0.88;
    window.speechSynthesis.speak(utterance);
  }

  function renderList() {
    var host = contentNode();
    host.replaceChildren();
    var words = starredRecords();
    if (!words.length) {
      var empty = document.createElement('div');
      empty.className = 'tw-star-empty';
      empty.textContent = 'ماكو كلمات مميزة بعد. ارجع لبنك الكلمات واضغط ☆ يم الكلمة.';
      host.appendChild(empty);
      return;
    }
    words.forEach(function (record) {
      var row = document.createElement('div');
      row.className = 'tw-star-row';
      var main = document.createElement('div');
      main.className = 'tw-star-row-main';
      var word = document.createElement('strong');
      word.textContent = record.word + ' — ';
      var meaning = document.createElement('span');
      meaning.textContent = record.meaning || 'بدون ترجمة';
      var badge = document.createElement('div');
      badge.className = 'tw-star-badge';
      badge.textContent = (record.lang === 'de' ? 'ألماني' : 'إنجليزي') + ' · ' + record.level + ' · ' + (record.starType === 'gold' ? 'ذهبية: كتابة' : 'فضية: بطاقات وكتابة');
      main.appendChild(word);
      main.appendChild(meaning);
      main.appendChild(badge);
      var actions = document.createElement('div');
      actions.className = 'tw-star-actions';
      var change = document.createElement('button');
      change.type = 'button';
      change.className = 'tw-star-action tw-star-small';
      change.textContent = record.starType === 'silver' ? '★ فضية' : '★ ذهبية';
      change.title = 'تغيير نوع النجمة';
      change.addEventListener('click', function () { setStar(record.key, nextStarType(record.key)); renderList(); });
      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'tw-star-action tw-star-small';
      remove.textContent = 'إزالة';
      remove.addEventListener('click', function () { setStar(record.key, null); renderList(); });
      actions.appendChild(change);
      actions.appendChild(remove);
      row.appendChild(main);
      row.appendChild(actions);
      host.appendChild(row);
    });
  }

  function startPractice(mode) {
    var records = mode === 'cards' ? starredRecords('silver') : mode === 'writing' ? starredRecords() : [];
    if (mode === 'list') { renderList(); return; }
    if (!records.length) {
      var host = contentNode();
      host.replaceChildren();
      var empty = document.createElement('div');
      empty.className = 'tw-star-empty';
      empty.textContent = mode === 'cards' ? 'ماكو كلمات فضية للبطاقات. خلّي النجمة فضية من بنك الكلمات.' : 'ماكو كلمات بالنجوم حتى تتدرب عليها.';
      host.appendChild(empty);
      return;
    }
    currentPractice = { mode: mode, records: records };
    practiceIndex = 0;
    showingAnswer = false;
    renderPractice();
  }

  function renderPractice() {
    if (!currentPractice) return;
    var host = contentNode();
    host.replaceChildren();
    var record = currentPractice.records[practiceIndex];
    var progress = document.createElement('p');
    progress.className = 'tw-star-note';
    progress.textContent = (currentPractice.mode === 'cards' ? 'بطاقات فضية' : 'تدريب كتابة') + ' · ' + (practiceIndex + 1) + ' / ' + currentPractice.records.length;
    var card = document.createElement('div');
    card.className = 'tw-star-card';
    var title = document.createElement('div');
    title.className = 'tw-star-word';
    title.textContent = record.word;
    var sub = document.createElement('div');
    sub.className = 'tw-star-meaning';
    var controls = document.createElement('div');
    controls.className = 'tw-star-controls';
    var result = document.createElement('div');
    result.className = 'tw-star-result';

    if (currentPractice.mode === 'cards') {
      sub.textContent = showingAnswer ? (record.meaning || 'ماكو ترجمة محفوظة لهالكلمة') : 'حاول تتذكر المعنى، وبعدين اكشف الإجابة';
      var listen = document.createElement('button');
      listen.className = 'tw-star-action'; listen.type = 'button'; listen.textContent = '🔊 اسمع';
      listen.addEventListener('click', function () { speak(record.word, record.lang); });
      var flip = document.createElement('button');
      flip.className = 'tw-star-action'; flip.type = 'button'; flip.textContent = showingAnswer ? 'إخفاء الإجابة' : 'اكشف الإجابة';
      flip.addEventListener('click', function () { showingAnswer = !showingAnswer; renderPractice(); });
      controls.appendChild(listen); controls.appendChild(flip);
      if (record.example) {
        var example = document.createElement('div'); example.className = 'tw-star-example'; example.textContent = record.example;
        if (showingAnswer) card.appendChild(example);
      }
    } else {
      sub.textContent = record.meaning || 'اكتب الكلمة باللغة الإنجليزية أو الألمانية';
      var input = document.createElement('input');
      input.className = 'tw-star-input'; input.type = 'text'; input.autocomplete = 'off'; input.spellcheck = false;
      input.setAttribute('aria-label', 'اكتب الكلمة باللغة الهدف');
      input.placeholder = 'اكتب الكلمة هنا…';
      var check = document.createElement('button'); check.className = 'tw-star-action'; check.type = 'button'; check.textContent = 'تحقق';
      check.addEventListener('click', function () {
        var answer = normalize(input.value);
        var expected = normalize(record.word);
        if (answer === expected) { result.textContent = 'صحيح ✓'; result.style.color = 'var(--ok,#20804c)'; }
        else { result.textContent = 'مو صحيح بعد — حاول مرة ثانية، أو اكشف الإجابة.'; result.style.color = 'var(--danger,#b33)'; }
      });
      var reveal = document.createElement('button'); reveal.className = 'tw-star-action'; reveal.type = 'button'; reveal.textContent = 'اكشف الإجابة';
      reveal.addEventListener('click', function () { result.textContent = 'الإجابة: ' + record.word; result.style.color = 'var(--ink,#222)'; });
      controls.appendChild(input); controls.appendChild(check); controls.appendChild(reveal);
      setTimeout(function () { if (input.isConnected) input.focus(); }, 0);
    }

    var nav = document.createElement('div'); nav.className = 'tw-star-controls';
    var prev = document.createElement('button'); prev.className = 'tw-star-action'; prev.type = 'button'; prev.textContent = 'السابق';
    prev.disabled = practiceIndex === 0;
    prev.addEventListener('click', function () { practiceIndex = Math.max(0, practiceIndex - 1); showingAnswer = false; renderPractice(); });
    var next = document.createElement('button'); next.className = 'tw-star-action'; next.type = 'button'; next.textContent = practiceIndex === currentPractice.records.length - 1 ? 'إنهاء' : 'التالي';
    next.addEventListener('click', function () {
      if (practiceIndex >= currentPractice.records.length - 1) { currentPractice = null; renderList(); return; }
      practiceIndex += 1; showingAnswer = false; renderPractice();
    });
    nav.appendChild(prev); nav.appendChild(next);
    card.appendChild(title); card.appendChild(sub); card.appendChild(controls); card.appendChild(result);
    host.appendChild(progress); host.appendChild(card); host.appendChild(nav);
  }

  function boot() {
    ensureStyles();
    ensureListButton();
    refreshBankButtons();
    updateListButton();
    var bank = document.getElementById('view-bank');
    if (bank && window.MutationObserver) {
      var observer = new MutationObserver(function () {
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(function () { ensureListButton(); refreshBankButtons(); updateListButton(); }, 80);
      });
      observer.observe(bank, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'aria-pressed'] });
    }
    document.addEventListener('click', function (event) {
      if (event.target.closest && event.target.closest('#bankLangEn, #bankLangDe')) setTimeout(refreshBankButtons, 50);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
