/*
 * Page code: rendering, editing, saving, export/import, solver and settings UI.
 * All the math lives in calc.js (window.GradeCalc).
 */
(function () {
  'use strict';

  var GC = window.GradeCalc;
  var STORAGE_KEY = 'gradeCalculator.v1';
  var COURSE_NAME_MAX = 40;

  // Name, short name (results table) and phrase (solver sentences) for each course part.
  var PARTS = {
    term: { label: 'Term', short: 'Term', phrase: 'the term' },
    cpt: { label: 'CPT', short: 'CPT', phrase: 'the CPT' },
    final: { label: 'Final exam', short: 'Final exam', phrase: 'the final exam' },
    attendance: { label: 'Attendance & Participation', short: 'Attendance', phrase: 'attendance & participation' }
  };

  var tabsEl = document.getElementById('tabs');
  var tabsBar = document.getElementById('tabs-bar');
  var panelsEl = document.getElementById('panels');
  var fileInput = document.getElementById('import-file');
  var toastEl = document.getElementById('toast');
  var miniBar = document.getElementById('mini-bar');

  var state = loadState();
  var solverState = {};
  var openOptions = {}; // entry key -> true while its options row is showing
  var shownMarks = {}; // course id -> the marks last shown, so a change can ease in

  function solverFor(cid) {
    return solverState[cid] || (solverState[cid] = { target: '', afterBoost: false, solveFor: 'final', values: {} });
  }

  // ---------------------------------------------------------------- helpers

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function str(v) { return v == null ? '' : String(v); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function pct(x) { return x == null ? '—' : GC.format2(x) + '%'; }
  function plainNum(x) { return String(Math.round(x * 10000) / 10000); }
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }

  var toastTimer, toastAction = null;
  /** Shows a short message at the bottom. opts = {action: 'Undo', onAction: fn}. */
  function toast(msg, opts) {
    opts = opts || {};
    toastAction = opts.onAction || null;
    toastEl.innerHTML = esc(msg) + (opts.action ? ' <button type="button" class="toast-btn">' + esc(opts.action) + '</button>' : '');
    toastEl.classList.add('show');
    toastEl.classList.toggle('has-action', !!opts.action);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, opts.action ? 6000 : 2600);
  }
  function hideToast() {
    toastEl.classList.remove('show', 'has-action');
    toastAction = null;
  }
  toastEl.addEventListener('click', function (e) {
    if (!e.target.closest('.toast-btn') || !toastAction) return;
    var fn = toastAction;
    hideToast();
    fn();
  });

  // ------------------------------------------------------------ data model

  function blankMark() { return { score: '', outOf: '', pct: '' }; }

  function newAssessment(cid, type) {
    var a = { id: uid(), name: '', type: type || 'test', weight: '', predicted: false, asPercent: false, disabled: false };
    if (GC.COURSES[cid].categories) {
      a.marks = {};
      GC.CATEGORY_ORDER.forEach(function (k) { a.marks[k] = blankMark(); });
    } else {
      a.score = '';
      a.outOf = '';
      a.pct = '';
    }
    return a;
  }

  function newCpt() {
    return { id: uid(), name: '', score: '', outOf: '', pct: '', predicted: false, asPercent: false, disabled: false };
  }

  function blankCourse() {
    return {
      assessments: [],
      cpt: [],
      final: { score: '', outOf: '100', pct: '', predicted: false, asPercent: false },
      attendance: { score: '', outOf: '10', pct: '', predicted: false, asPercent: false },
      settings: {}
    };
  }

  function typeExists(cid, settings, type) {
    if (Object.prototype.hasOwnProperty.call(GC.COURSES[cid].types, type)) return true;
    return (settings.customTypes || []).some(function (ct) { return ct.id === type; });
  }

  function normalizeMark(raw) {
    raw = isObj(raw) ? raw : {};
    return { score: str(raw.score), outOf: str(raw.outOf), pct: str(raw.pct) };
  }

  function normalizeAssessment(cid, raw, settings) {
    var a = newAssessment(cid);
    if (raw.id) a.id = String(raw.id);
    a.name = str(raw.name);
    a.type = typeExists(cid, settings, raw.type) ? raw.type : 'test';
    a.weight = str(raw.weight);
    a.predicted = !!raw.predicted;
    a.asPercent = !!raw.asPercent;
    a.disabled = !!raw.disabled;
    if (GC.COURSES[cid].categories) {
      GC.CATEGORY_ORDER.forEach(function (k) { a.marks[k] = normalizeMark(isObj(raw.marks) ? raw.marks[k] : null); });
    } else {
      var m = normalizeMark(raw);
      a.score = m.score;
      a.outOf = m.outOf;
      a.pct = m.pct;
    }
    return a;
  }

  function normalizeSettings(cid, raw) {
    var def = GC.COURSES[cid];
    var s = {};
    if (!isObj(raw)) return s;
    ['components', 'categories', 'types'].forEach(function (group) {
      if (!def[group] || !isObj(raw[group])) return;
      var g = {};
      Object.keys(def[group]).forEach(function (k) {
        if (raw[group][k] != null) g[k] = str(raw[group][k]);
      });
      s[group] = g;
    });
    if (Array.isArray(raw.customTypes)) {
      s.customTypes = raw.customTypes.filter(isObj).map(function (ct) {
        return { id: ct.id ? String(ct.id) : 'ct-' + uid(), label: str(ct.label), weight: str(ct.weight) };
      });
    }
    return s;
  }

  function normalizeCourse(cid, raw) {
    var c = blankCourse();
    if (!isObj(raw)) return c;
    c.settings = normalizeSettings(cid, raw.settings);
    if (Array.isArray(raw.assessments)) {
      c.assessments = raw.assessments.filter(isObj).map(function (a) { return normalizeAssessment(cid, a, c.settings); });
    }
    if (Array.isArray(raw.cpt)) {
      c.cpt = raw.cpt.filter(isObj).map(function (e) {
        var x = normalizeMark(e);
        x.id = e.id ? String(e.id) : uid();
        x.name = str(e.name);
        x.predicted = !!e.predicted;
        x.asPercent = !!e.asPercent;
        x.disabled = !!e.disabled;
        return x;
      });
    }
    ['final', 'attendance'].forEach(function (slot) {
      if (!isObj(raw[slot])) return;
      var x = normalizeMark(raw[slot]);
      x.predicted = !!raw[slot].predicted;
      x.asPercent = !!raw[slot].asPercent;
      c[slot] = x;
    });
    return c;
  }

  // ----------------------------------------------------- starter lists
  // defaults.js holds each built-in course's starting assessments. A first-time
  // visitor gets them once; after that they're ordinary entries. "Clear my marks"
  // puts a course back to its starting list.

  function starterList(cid, listName) {
    var defs = (window.COURSE_DEFAULTS || {})[cid];
    var list = isObj(defs) && Array.isArray(defs[listName]) ? defs[listName] : [];
    return list.filter(function (d) { return isObj(d) && str(d.name).trim(); });
  }

  function hasStarters(cid) {
    return starterList(cid, 'assessments').length + starterList(cid, 'cpt').length > 0;
  }

  function makeStarterAssessment(cid, settings, d) {
    var a = newAssessment(cid, typeExists(cid, settings, d.type) ? d.type : 'test');
    a.name = str(d.name).trim();
    if (d.weight != null) a.weight = str(d.weight);
    if (GC.COURSES[cid].categories) {
      // A category the starter leaves out isn't tested, so its "out of" is blank.
      GC.CATEGORY_ORDER.forEach(function (k) {
        a.marks[k].outOf = isObj(d.outOf) && d.outOf[k] != null ? str(d.outOf[k]) : '';
      });
    } else {
      a.outOf = str(d.outOf);
    }
    return a;
  }

  function makeStarterCpt(d) {
    var e = newCpt();
    e.name = str(d.name).trim();
    e.outOf = str(d.outOf);
    return e;
  }

  /**
   * Replaces a course's assessments (and CPT marks) with its starting list,
   * with blank scores. Final exam, attendance and weights are left alone.
   */
  function fillStarters(cid, c) {
    c.assessments = starterList(cid, 'assessments').map(function (d) { return makeStarterAssessment(cid, c.settings, d); });
    if (GC.COURSES[cid].parts.indexOf('cpt') !== -1) c.cpt = starterList(cid, 'cpt').map(makeStarterCpt);
  }

  // ------------------------------------------------------- course list
  // Built-in courses (calc.js) can be hidden; courses people make themselves
  // (state.customCourses) can be renamed and deleted. Both keep their marks in
  // state.courses[id].

  function customIds(s) { return s.customCourses.map(function (cc) { return cc.id; }); }

  /** Courses that get a tab, in tab order: built-ins first, then the person's own. */
  function visibleIn(s) {
    return GC.COURSE_ORDER.filter(function (cid) { return s.hidden.indexOf(cid) === -1; }).concat(customIds(s));
  }
  function visibleCourses() { return visibleIn(state); }

  function findCustomCourse(id) {
    for (var i = 0; i < state.customCourses.length; i++) if (state.customCourses[i].id === id) return state.customCourses[i];
    return null;
  }

  function normalizeCustomCourses(list) {
    var seen = {};
    return (Array.isArray(list) ? list : []).filter(function (cc) {
      if (!isObj(cc) || !/^cc-[a-z0-9]+$/i.test(str(cc.id)) || seen[cc.id]) return false;
      seen[cc.id] = true;
      return true;
    }).map(function (cc) {
      return {
        id: String(cc.id),
        name: str(cc.name).trim().slice(0, COURSE_NAME_MAX) || 'Untitled course',
        ap: !!cc.ap, cpt: !!cc.cpt, categories: !!cc.categories
      };
    });
  }

  /** Makes GC.COURSES hold exactly these custom courses (plus the built-ins). */
  function registerCustomCourses(list) {
    Object.keys(GC.COURSES).forEach(function (cid) { if (GC.COURSES[cid].custom) delete GC.COURSES[cid]; });
    list.forEach(function (cc) { GC.COURSES[cc.id] = GC.customCourse(cc); });
  }

  function normalizeState(raw) {
    raw = isObj(raw) ? raw : {};
    var s = { version: 1, active: 'physics', courses: {}, customCourses: normalizeCustomCourses(raw.customCourses), hidden: [] };
    registerCustomCourses(s.customCourses);
    if (Array.isArray(raw.hidden)) {
      s.hidden = GC.COURSE_ORDER.filter(function (cid) { return raw.hidden.indexOf(cid) !== -1; });
    }
    if (!visibleIn(s).length) s.hidden = []; // always at least one course showing
    var courses = isObj(raw.courses) ? raw.courses : {};
    GC.COURSE_ORDER.concat(customIds(s)).forEach(function (cid) { s.courses[cid] = normalizeCourse(cid, courses[cid]); });
    var visible = visibleIn(s);
    s.active = visible.indexOf(raw.active) !== -1 ? raw.active : visible[0];
    return s;
  }

  function loadState() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) { raw = null; }
    var s = normalizeState(raw);
    // Nothing saved yet: a first-time visitor, so start each course with its starting list.
    if (raw == null) GC.COURSE_ORDER.forEach(function (cid) { fillStarters(cid, s.courses[cid]); });
    return s;
  }

  var saveWarned = false;
  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      if (!saveWarned) {
        saveWarned = true;
        toast('Marks can\'t be saved on this device. Export a backup to keep them.');
      }
    }
  }

  function weightsFor(cid) { return GC.effectiveWeights(cid, state.courses[cid].settings); }
  function typesFor(cid) { return GC.typeList(cid, state.courses[cid].settings); }

  function hasPredicted(c) {
    return c.assessments.some(function (a) { return a.predicted && !a.disabled; }) ||
      c.cpt.some(function (e) { return e.predicted && !e.disabled; }) ||
      c.final.predicted || c.attendance.predicted;
  }

  function listKey(kind) { return kind === 'cpt' ? 'cpt' : 'assessments'; }

  function findEntry(cid, el) {
    var c = state.courses[cid];
    var kind = el.getAttribute('data-kind');
    var id = el.getAttribute('data-id');
    if (kind === 'single') return c[id];
    var list = c[listKey(kind)];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function setField(obj, field, value) {
    var parts = field.split('.');
    if (parts.length === 2) obj.marks[parts[0]][parts[1]] = value;
    else obj[field] = value;
  }

  /** True if no "out of" has been entered, so a percentage is the only way to predict it. */
  function hasNoOutOf(obj) {
    var marks = obj.marks ? GC.CATEGORY_ORDER.map(function (k) { return obj.marks[k]; }) : [obj];
    return marks.every(function (m) { return str(m.outOf).trim() === ''; });
  }

  function findCustomType(cid, id) {
    var list = state.courses[cid].settings.customTypes || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  // ---------------------------------------------------------------- render

  function renderTabs() {
    tabsEl.innerHTML = visibleCourses().map(function (cid) {
      var on = cid === state.active;
      return '<button type="button" class="tab" role="tab" id="tab-' + cid + '" data-tab="' + cid + '"' +
        ' aria-controls="panel-' + cid + '" aria-selected="' + on + '" tabindex="' + (on ? 0 : -1) + '">' +
        esc(GC.COURSES[cid].shortName) + '</button>';
    }).join('');
    var on = document.getElementById('tab-' + state.active);
    if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function setActive(cid, focus) {
    state.active = cid;
    save();
    each(tabsEl.querySelectorAll('.tab'), function (t) {
      var on = t.getAttribute('data-tab') === cid;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
      if (on) t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    each(panelsEl.children, function (p) {
      p.hidden = p.getAttribute('data-course') !== cid;
    });
    renderMiniBar();
  }

  function panelShell(cid) {
    var def = GC.COURSES[cid];
    var html = '<section class="panel" id="panel-' + cid + '" role="tabpanel" aria-labelledby="course-title-' + cid + '" data-course="' + cid + '"' +
      (cid === state.active ? '' : ' hidden') + '><div class="panel-main">';
    html += '<h2 class="course-name" id="course-title-' + cid + '">' + esc(def.name) + '</h2>';

    html += '<section class="block block-assessments"><h3>Assessments</h3>';
    if (def.categories) {
      html += '<p class="hint">Enter Knowledge, Thinking, Communication and Application separately. ' +
        'Leave a category blank if the assessment didn\'t test it.</p>';
    }
    html += '<div class="rows" data-region="assessments"></div><div class="list-actions">' +
      '<button type="button" class="add-btn" data-action="add-assessment">+ Add assessment</button>' +
      '<button type="button" class="add-btn predict" data-action="add-prediction">+ Add prediction</button>' +
      (hasStarters(cid) ? '<button type="button" class="quiet-btn" data-action="clear-marks">Clear my marks</button>' : '') +
      '</div></section>';

    if (def.parts.indexOf('cpt') !== -1) {
      html += '<section class="block block-cpt"><h3>CPT</h3>' +
        '<p class="hint">Together these count as total score divided by total out of.</p>' +
        '<div class="rows" data-region="cpt"></div><div class="list-actions">' +
        '<button type="button" class="add-btn" data-action="add-cpt">+ Add CPT mark</button></div></section>';
    }

    html += '<section class="block block-singles"><h3>Final exam and attendance</h3>' +
      '<p class="hint">Leave these blank until you know them. Blank parts are left out of your mark.</p>' +
      '<div class="rows" data-region="singles"></div></section>';

    html += '<details class="block fold block-settings"><summary><span class="fold-title">Weights and assessment types</span>' +
      '<span class="fold-sub">Change how much each part counts, or add your own types</span></summary><div data-region="settings"></div></details>';
    html += '</div><div class="panel-side">' +
      '<section class="card summary" data-region="results" aria-label="Course mark"></section>' +
      '<section class="card solver-card"><h3>What do I need?</h3><div data-region="solver"></div></section>' +
      '</div></section>';
    return html;
  }

  function numInput(field, value, label, placeholder) {
    return '<input type="text" inputmode="decimal" autocomplete="off" class="blank num" data-field="' + field + '"' +
      ' value="' + esc(value) + '" placeholder="' + placeholder + '" aria-label="' + esc(label) + '">';
  }

  /** Score / out of inputs, or a single percentage input for a predicted entry entered as a percentage. */
  function scoreHtml(prefix, m, label, asPercent) {
    if (asPercent) {
      return '<span class="score">' + numInput(prefix + 'pct', m.pct, label + ' predicted percentage', '') +
        '<span class="unit" aria-hidden="true">%</span></span>';
    }
    return '<span class="score">' +
      numInput(prefix + 'score', m.score, label + ' score', 'score') +
      '<span class="slash" aria-hidden="true">/</span>' +
      numInput(prefix + 'outOf', m.outOf, label + ' out of', 'out of') + '</span>';
  }

  var ICON_GRIP = '<svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true" focusable="false">' +
    '<circle cx="2" cy="2" r="1.6"/><circle cx="8" cy="2" r="1.6"/><circle cx="2" cy="8" r="1.6"/>' +
    '<circle cx="8" cy="8" r="1.6"/><circle cx="2" cy="14" r="1.6"/><circle cx="8" cy="14" r="1.6"/></svg>';
  var ICON_MORE = '<svg width="18" height="4" viewBox="0 0 18 4" aria-hidden="true" focusable="false">' +
    '<circle cx="2" cy="2" r="2"/><circle cx="9" cy="2" r="2"/><circle cx="16" cy="2" r="2"/></svg>';

  function entryKey(cid, kind, id) { return cid + ':' + kind + ':' + id; }

  function entryStart(cid, kind, id, obj, extra) {
    var cls = 'entry' + (extra || '') + (obj.predicted && !obj.disabled ? ' is-predicted' : '') +
      (obj.disabled ? ' is-off' : '') + (openOptions[entryKey(cid, kind, id)] ? ' is-open' : '');
    return '<div class="' + cls + '" data-kind="' + kind + '" data-id="' + esc(id) + '">';
  }

  /** Drag grip (drag, or arrow keys while focused) and the count checkbox. */
  function rowControls(obj, context) {
    return '<button type="button" class="drag-handle" aria-label="Move ' + esc(context) + '. Use the up and down arrow keys."' +
      ' title="Drag to move">' + ICON_GRIP + '</button>' +
      '<input type="checkbox" class="count-check" data-field="counted"' + (obj.disabled ? '' : ' checked') +
      ' aria-label="Count ' + esc(context) + ' in my mark" title="Count this in my mark">';
  }

  function predictedTag(obj) {
    return obj.predicted ? '<span class="tag">Predicted</span>' : '';
  }

  function nameCell(obj, placeholder, label) {
    return '<div class="name-cell"><input type="text" class="blank name" data-field="name" value="' + esc(obj.name) + '"' +
      ' placeholder="' + placeholder + '" aria-label="' + label + '" autocomplete="off">' + predictedTag(obj) + '</div>';
  }

  function moreBtn(cid, kind, id, context) {
    var open = !!openOptions[entryKey(cid, kind, id)];
    return '<button type="button" class="more-btn" data-action="toggle-options" aria-expanded="' + open + '"' +
      ' aria-label="Options for ' + esc(context) + '" title="Options">' + ICON_MORE + '</button>';
  }

  /**
   * The row under an entry that ⋯ opens: Predicted, how a prediction is entered,
   * and (for assessments) its own weight and Delete.
   */
  function optionsHtml(cid, kind, id, obj, context, typeWeight) {
    var open = !!openOptions[entryKey(cid, kind, id)];
    var group = 'enter-' + cid + '-' + kind + '-' + id;
    var html = '<div class="entry-options"' + (open ? '' : ' hidden') + '>' +
      '<label class="switch"><input type="checkbox" role="switch" data-field="predicted"' + (obj.predicted ? ' checked' : '') + '>' +
      '<span class="switch-track" aria-hidden="true"></span> Predicted</label>';
    if (obj.predicted) {
      html += '<fieldset class="seg"><legend>Enter as</legend>' +
        '<label><input type="radio" name="' + esc(group) + '" data-field="asPercent" value="0"' + (obj.asPercent ? '' : ' checked') + '><span>Score</span></label>' +
        '<label><input type="radio" name="' + esc(group) + '" data-field="asPercent" value="1"' + (obj.asPercent ? ' checked' : '') + '><span>Percent</span></label>' +
        '</fieldset>';
    }
    if (typeWeight != null) {
      html += '<label class="weight-field">Weight ' +
        '<input type="text" inputmode="decimal" autocomplete="off" class="blank num small" data-field="weight" value="' + esc(obj.weight) + '"' +
        ' placeholder="' + typeWeight + '" aria-label="' + esc(context) + ' weight (blank uses the type weight of ' + typeWeight + ')"></label>';
    }
    if (kind !== 'single') {
      html += '<button type="button" class="delete-btn" data-action="delete-entry">Delete</button>';
    }
    return html + '</div>';
  }

  function assessmentHtml(cid, a, index) {
    var def = GC.COURSES[cid];
    var context = a.name ? a.name : 'Assessment ' + (index + 1);
    var asPercent = GC.usesPercent(a);
    var typeWeight = plainNum(weightsFor(cid).types[a.type] || 0);
    var options = typesFor(cid).map(function (t) {
      return '<option value="' + esc(t.id) + '"' + (t.id === a.type ? ' selected' : '') + '>' + esc(t.label) + '</option>';
    }).join('');

    var html = entryStart(cid, 'assessment', a.id, a, def.categories ? ' has-cats' : '') +
      '<div class="entry-row">' + rowControls(a, context) + nameCell(a, 'Untitled assessment', 'Assessment name') +
      '<div class="entry-line"><select class="type-select" data-field="type" aria-label="' + esc(context) + ' type">' + options + '</select>' +
      (def.categories ? '' : scoreHtml('', a, context, asPercent) + '<span class="pct" data-pct=""></span>') +
      '</div>' + moreBtn(cid, 'assessment', a.id, context) + '</div>';
    if (def.categories) {
      html += '<div class="cats">' + GC.CATEGORY_ORDER.map(function (k) {
        return '<div class="cat-row"><abbr class="cat" title="' + GC.CATEGORY_LABELS[k] + '">' + k + '</abbr>' +
          scoreHtml(k + '.', a.marks[k], context + ' ' + GC.CATEGORY_LABELS[k], asPercent) +
          '<span class="pct" data-pct="' + k + '"></span></div>';
      }).join('') + '</div>';
    }
    return html + optionsHtml(cid, 'assessment', a.id, a, context, typeWeight) + '</div>';
  }

  function cptHtml(cid, e, index) {
    var context = e.name ? e.name : 'CPT mark ' + (index + 1);
    return entryStart(cid, 'cpt', e.id, e) +
      '<div class="entry-row">' + rowControls(e, context) + nameCell(e, 'Untitled CPT mark', 'CPT mark name') +
      '<div class="entry-line">' + scoreHtml('', e, context, GC.usesPercent(e)) + '<span class="pct" data-pct=""></span></div>' +
      moreBtn(cid, 'cpt', e.id, context) + '</div>' +
      optionsHtml(cid, 'cpt', e.id, e, context, null) + '</div>';
  }

  function singleHtml(cid, slot) {
    var e = state.courses[cid][slot];
    var title = PARTS[slot].label;
    return entryStart(cid, 'single', slot, e, ' single') +
      '<div class="entry-row"><div class="name-cell static"><span class="name-text">' + esc(title) +
      '<span class="part-weight" data-weight="' + slot + '"></span></span>' + predictedTag(e) + '</div>' +
      '<div class="entry-line">' + scoreHtml('', e, title, GC.usesPercent(e)) + '<span class="pct" data-pct=""></span></div>' +
      moreBtn(cid, 'single', slot, title) + '</div>' +
      optionsHtml(cid, 'single', slot, e, title, null) + '</div>';
  }

  function region(cid, name) {
    return document.querySelector('#panel-' + cid + ' [data-region="' + name + '"]');
  }

  function renderAssessments(cid) {
    var list = state.courses[cid].assessments;
    var el = region(cid, 'assessments');
    el.innerHTML = list.length
      ? list.map(function (a, i) { return assessmentHtml(cid, a, i); }).join('')
      : '<p class="empty-list">No assessments yet. Add your first test or quiz.</p>';
    each(el.querySelectorAll('.entry'), function (e) { updateEntry(cid, e); });
  }

  function renderCpt(cid) {
    var el = region(cid, 'cpt');
    if (!el) return;
    var list = state.courses[cid].cpt;
    el.innerHTML = list.length
      ? list.map(function (e, i) { return cptHtml(cid, e, i); }).join('')
      : '<p class="empty-list">No CPT marks yet.</p>';
    each(el.querySelectorAll('.entry'), function (e) { updateEntry(cid, e); });
  }

  function renderSingles(cid) {
    var el = region(cid, 'singles');
    el.innerHTML = singleHtml(cid, 'final') + singleHtml(cid, 'attendance');
    each(el.querySelectorAll('.entry'), function (e) { updateEntry(cid, e); });
    updateSettingsInfo(cid);
  }

  function renderList(cid, kind) {
    if (kind === 'cpt') renderCpt(cid);
    else if (kind === 'single') renderSingles(cid);
    else renderAssessments(cid);
  }

  function markInvalid(input, bad) { if (input) input.classList.toggle('invalid', bad); }

  /** Updates an entry's percentages, predicted styling and invalid-input highlighting. */
  function updateEntry(cid, el) {
    var obj = findEntry(cid, el);
    if (!obj) return;
    var asPercent = GC.usesPercent(obj);
    el.classList.toggle('is-predicted', !!obj.predicted && !obj.disabled);
    el.classList.toggle('is-off', !!obj.disabled);
    each(el.querySelectorAll('.pct'), function (span) {
      var cat = span.getAttribute('data-pct');
      var m = cat ? obj.marks[cat] : obj;
      var prefix = cat ? cat + '.' : '';
      if (asPercent) {
        // The percentage is what was typed, so there's nothing to show beside it.
        span.textContent = '';
        var pt = str(m.pct).trim(), pn = GC.toNumber(pt);
        markInvalid(el.querySelector('[data-field="' + prefix + 'pct"]'), pt !== '' && (pn == null || pn < 0));
        return;
      }
      var p = GC.percent(m.score, m.outOf);
      span.textContent = p == null ? '' : GC.format2(p) + '%';
      var s = GC.toNumber(m.score), o = GC.toNumber(m.outOf);
      var scoreText = str(m.score).trim(), outText = str(m.outOf).trim();
      markInvalid(el.querySelector('[data-field="' + prefix + 'score"]'), scoreText !== '' && (s == null || s < 0));
      markInvalid(el.querySelector('[data-field="' + prefix + 'outOf"]'),
        (outText !== '' && (o == null || o <= 0)) || (outText === '' && scoreText !== ''));
    });
    var weightInput = el.querySelector('[data-field="weight"]');
    if (weightInput) {
      var wt = str(obj.weight).trim(), wn = GC.toNumber(wt);
      markInvalid(weightInput, wt !== '' && (wn == null || wn < 0));
    }
  }

  // --------------------------------------------------------------- results

  function marksFor(cid) {
    var c = state.courses[cid];
    var w = weightsFor(cid);
    var cur = GC.courseMark(cid, c, w, false);
    var pred = hasPredicted(c) ? GC.courseMark(cid, c, w, true) : null;
    return { w: w, cur: cur, pred: pred && pred.raw != null ? pred : null, anyPred: hasPredicted(c) };
  }

  function renderResults(cid) {
    var def = GC.COURSES[cid];
    var m = marksFor(cid);
    var cur = m.cur, pred = m.pred, w = m.w;
    var html = '';

    if (Math.abs(cur.totalWeight - 100) > 1e-9) {
      html += '<p class="weight-warning">The course weights add up to ' + plainNum(cur.totalWeight) +
        '%, not 100%. Fix them under Weights and assessment types.</p>';
    }

    if (cur.raw == null && !pred) {
      region(cid, 'results').innerHTML = html +
        '<p class="score-empty">Enter a mark and your course mark shows up here.</p>';
      if (cid === state.active) renderMiniBar();
      return;
    }

    if (cur.raw != null) {
      html += '<div class="score-top"><div class="pen-mark" role="img" aria-label="Current mark ' + pct(cur.raw) + '">' +
        '<span class="pen-value">' + pct(cur.raw) + '</span></div>' +
        (def.ap ? '<p class="boost"><span class="boost-value">' + pct(cur.boosted) + '</span><span class="boost-label">with AP boost</span></p>' : '') +
        '</div><p class="score-caption">Your mark from real marks only</p>';
    } else {
      html += '<p class="score-empty">No real marks yet, only predictions.</p>';
    }

    if (pred) {
      var delta = cur.raw != null ? pred.raw - cur.raw : null;
      html += '<div class="what-if"><span class="what-if-label">With predictions</span>' +
        '<span class="what-if-value">' + pct(pred.raw) + '</span>' +
        (delta == null ? '' : '<span class="delta">' + (delta >= 0 ? '+' : '−') + GC.format2(Math.abs(delta)) + '</span>') +
        (def.ap ? '<span class="what-if-extra">' + pct(pred.boosted) + ' with AP boost</span>' : '') + '</div>';
    } else if (!m.anyPred) {
      html += '<p class="what-if-hint">Add a prediction to see what your mark could be.</p>';
    }

    if (cur.raw != null) {
      html += '<table class="sheet"><thead><tr><th scope="col">Part</th><th scope="col">Mark</th><th scope="col">Weight</th></tr></thead><tbody>';
      def.parts.forEach(function (p) {
        html += sheetRow(PARTS[p].short, cur.parts[p], w.components[p], false);
        if (p === 'term' && cur.categories) {
          GC.CATEGORY_ORDER.forEach(function (k) {
            html += sheetRow(GC.CATEGORY_LABELS[k], cur.categories[k], w.categories[k], true);
          });
        }
      });
      html += '</tbody></table>';
      if (cur.usedWeight < cur.totalWeight - 1e-9) {
        html += '<p class="basis">Only ' + plainNum(cur.usedWeight) + '% of the course has marks so far. ' +
          'Those parts are scaled up to count as the whole mark.</p>';
      }
    }
    var box = region(cid, 'results');
    box.innerHTML = html;
    var shown = pct(cur.raw) + '|' + (pred ? pct(pred.raw) : '');
    if (shownMarks[cid] != null && shownMarks[cid] !== shown) {
      each(box.querySelectorAll('.pen-value, .boost-value, .what-if-value, .delta'), function (el) { el.classList.add('changed'); });
    }
    shownMarks[cid] = shown;
    if (cid === state.active) renderMiniBar();
  }

  function sheetRow(label, value, weight, sub) {
    return '<tr class="' + (sub ? 'sub' : '') + (value == null ? ' missing' : '') + '"><th scope="row">' + esc(label) + '</th>' +
      '<td>' + (value == null ? 'Not entered' : pct(value)) + '</td><td>' + plainNum(weight) + '%</td></tr>';
  }

  // ------------------------------------------------------------- mini bar
  // On phones, a bar at the bottom keeps the course mark in view once the
  // full summary has scrolled away.

  var wideScreen = window.matchMedia('(min-width: 900px)');

  function renderMiniBar() {
    var cid = state.active;
    var m = marksFor(cid);
    if (m.cur.raw == null && !m.pred) {
      miniBar.innerHTML = '';
    } else {
      miniBar.innerHTML = '<span class="mini-name">' + esc(GC.COURSES[cid].shortName) + '</span>' +
        (m.cur.raw != null ? '<span class="mini-mark">' + pct(m.cur.raw) + '</span>' : '') +
        (m.pred ? '<span class="mini-pred">' + pct(m.pred.raw) + ' predicted</span>' : '');
    }
    updateMiniBar();
  }

  function updateMiniBar() {
    var summary = region(state.active, 'results');
    var show = false;
    if (summary && miniBar.innerHTML && !wideScreen.matches) {
      show = summary.getBoundingClientRect().bottom < tabsBar.getBoundingClientRect().bottom;
    }
    miniBar.hidden = !show;
    document.body.classList.toggle('has-mini', show);
  }

  var miniQueued = false;
  window.addEventListener('scroll', function () {
    if (miniQueued) return;
    miniQueued = true;
    requestAnimationFrame(function () { miniQueued = false; updateMiniBar(); });
  }, { passive: true });
  window.addEventListener('resize', updateMiniBar);

  miniBar.addEventListener('click', function () {
    var summary = region(state.active, 'results');
    if (summary) summary.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // The tabs bar sticks to the top; other sticky things sit below it.
  function measureBar() {
    document.documentElement.style.setProperty('--bar-h', tabsBar.offsetHeight + 'px');
  }
  measureBar();
  if (window.ResizeObserver) new ResizeObserver(measureBar).observe(tabsBar);

  // ---------------------------------------------------------------- solver

  function renderSolver(cid) {
    var def = GC.COURSES[cid];
    var s = solverFor(cid);
    var html = '<label class="field"><span class="field-label">Course mark you want</span>' +
      '<span class="unit-field"><input type="text" inputmode="decimal" autocomplete="off" class="blank num wide" data-solver="target" value="' + esc(s.target) + '" placeholder="e.g. 90">' +
      '<span class="unit">%</span></span></label>';
    if (def.ap) {
      html += '<fieldset class="seg"><legend class="field-label">That mark is</legend>' +
        '<label><input type="radio" name="boost-' + cid + '" data-solver="boost" value="before"' + (s.afterBoost ? '' : ' checked') + '><span>Before AP boost</span></label>' +
        '<label><input type="radio" name="boost-' + cid + '" data-solver="boost" value="after"' + (s.afterBoost ? ' checked' : '') + '><span>After AP boost</span></label>' +
        '</fieldset>';
    }
    html += '<fieldset class="solver-parts"><legend class="field-label">Solve for</legend>' +
      '<p class="hint">The other parts use your real marks. Type over one to try a different mark.</p>';
    def.parts.forEach(function (p) {
      html += '<div class="solver-part"><label><input type="radio" name="solve-' + cid + '" data-solver="solveFor" value="' + p + '"' +
        (s.solveFor === p ? ' checked' : '') + '><span>' + esc(PARTS[p].label) + ' <span class="part-weight" data-solver-weight="' + p + '"></span></span></label>' +
        '<input type="text" inputmode="decimal" autocomplete="off" class="blank num" data-solver="value" data-part="' + p + '"' +
        ' value="' + esc(s.values[p] || '') + '" aria-label="' + esc(PARTS[p].label) + ' mark (%)"></div>';
    });
    html += '</fieldset><div class="solver-result" data-region="solver-result" role="status"></div>';
    region(cid, 'solver').innerHTML = html;
  }

  function updateSolver(cid) {
    var def = GC.COURSES[cid];
    var c = state.courses[cid];
    var s = solverFor(cid);
    var w = weightsFor(cid);
    var current = GC.courseMark(cid, c, w, false);
    var box = region(cid, 'solver');

    def.parts.forEach(function (p) {
      var input = box.querySelector('[data-part="' + p + '"]');
      var solving = s.solveFor === p;
      input.disabled = solving;
      input.placeholder = solving ? '?' : (current.parts[p] == null ? 'left out' : GC.format2(current.parts[p]));
      var typed = str(s.values[p]).trim();
      input.classList.toggle('invalid', !solving && typed !== '' && GC.toNumber(typed) == null);
      box.querySelector('[data-solver-weight="' + p + '"]').textContent = plainNum(w.components[p]) + '%';
    });

    var out = box.querySelector('[data-region="solver-result"]');
    out.className = 'solver-result';
    if (str(s.target).trim() === '') { out.innerHTML = ''; return; }

    function fail(msg) { out.className = 'solver-result bad'; out.innerHTML = msg; }

    var invalid = [];
    var parts = def.parts.map(function (p) {
      var value = null;
      if (p !== s.solveFor) {
        var typed = str(s.values[p]).trim();
        if (typed !== '') {
          value = GC.toNumber(typed);
          if (value == null) invalid.push(PARTS[p].label);
        } else {
          value = current.parts[p]; // null = no mark yet, so it's left out
        }
      }
      return { id: p, weight: w.components[p], value: value };
    });
    if (invalid.length) return fail('Enter a number for ' + esc(invalid.join(', ')) + '.');

    var r = GC.solve({ parts: parts, solveFor: s.solveFor, target: s.target, ap: def.ap, afterBoost: def.ap && s.afterBoost });
    if (!r.ok) {
      if (r.error === 'target-range' || r.error === 'no-target') return fail('Enter a course mark from 0 to 100.');
      if (r.error === 'zero-weight') return fail(esc(PARTS[s.solveFor].label) + ' has a weight of 0%, so it can\'t change your mark.');
      return fail('Pick one part to solve for.');
    }

    var label = PARTS[r.id].phrase;
    var targetText = GC.format2(GC.toNumber(s.target)) + '%' + (def.ap ? (s.afterBoost ? ' after the boost' : ' before the boost') : '');
    var leftOutNote = r.leftOut.length
      ? '<span class="solver-note">Left out because there\'s no mark yet: ' +
        esc(r.leftOut.map(function (p) { return PARTS[p].label; }).join(', ')) + '.</span>'
      : '';

    if (r.status === 'too-high') {
      return fail('<strong>Not possible.</strong> You\'d need <span class="need">' + pct(r.required) + '</span> on ' + label +
        ', which is above 100%.' + leftOutNote);
    }
    if (r.status === 'too-low') {
      return fail('<strong>Already there.</strong> You\'d need <span class="need">' + pct(r.required) + '</span> on ' + label +
        ', which is below 0%. Even 0% gets you more than ' + targetText + '.' + leftOutNote);
    }
    out.className = 'solver-result ok';
    if (r.status === 'any') {
      out.innerHTML = 'Any mark on ' + label + ' works. Your other marks already give you 100% after the boost.' + leftOutNote;
      return;
    }
    var html = 'You need ' + (r.atLeast ? 'at least ' : '') + '<span class="need">' + pct(r.required) + '</span> on ' + label +
      ' to get ' + targetText + '.';
    var entry = (r.id === 'final' || r.id === 'attendance') ? c[r.id] : null;
    var outOf = entry ? GC.toNumber(entry.outOf) : null;
    if (outOf != null && outOf > 0 && outOf !== 100) {
      html += ' That\'s ' + (r.atLeast ? 'at least ' : '') + GC.format2(r.required / 100 * outOf) + ' out of ' + plainNum(outOf) + '.';
    }
    if (def.ap && s.afterBoost) {
      html += r.atLeast
        ? '<span class="solver-note">Any mark of ' + pct(r.preTarget) + ' or more before the boost becomes 100%.</span>'
        : '<span class="solver-note">' + targetText + ' is ' + pct(r.preTarget) + ' before the boost.</span>';
    }
    out.innerHTML = html + leftOutNote;
  }

  // -------------------------------------------------------------- settings

  function settingInput(attrs, value, label, id) {
    return '<input type="text" inputmode="decimal" autocomplete="off" class="blank num" id="' + id + '" ' + attrs +
      ' value="' + esc(value) + '" aria-label="' + esc(label) + '">';
  }

  function renderSettings(cid) {
    var def = GC.COURSES[cid];
    var saved = state.courses[cid].settings;
    function row(group, key, label, unit) {
      var v = saved[group] && saved[group][key] != null ? saved[group][key] : plainNum(def[group][key]);
      var id = 'set-' + cid + '-' + group + '-' + key;
      return '<div class="setting-row"><label for="' + id + '">' + esc(label) + '</label>' +
        '<span class="unit-field">' + settingInput('data-setting="' + group + '" data-key="' + key + '"', v, label, id) +
        '<span class="unit">' + unit + '</span></span></div>';
    }

    var html = '<div class="settings-group"><h4>Course parts</h4>' +
      '<p class="hint">How much each part counts toward your course mark.</p>';
    def.parts.forEach(function (p) {
      if (p === 'term' && def.categories) {
        html += '<div class="setting-row"><span>Term <span class="part-weight">(the four categories below)</span></span>' +
          '<span class="unit-field"><span class="derived" data-derived="term"></span><span class="unit">%</span></span></div>';
      } else {
        html += row('components', p, PARTS[p].label, '%');
      }
    });
    html += '<p class="setting-total" data-region="weight-total"></p></div>';

    if (def.categories) {
      html += '<div class="settings-group"><h4>Term categories</h4>' +
        '<p class="hint">Each category\'s share of the whole course. Together they make up the term.</p>';
      GC.CATEGORY_ORDER.forEach(function (k) { html += row('categories', k, GC.CATEGORY_LABELS[k], '%'); });
      html += '</div>';
    }

    html += '<div class="settings-group"><h4>Assessment types</h4>' +
      '<p class="hint">How much each type counts compared with a test. A quiz at 0.5 counts half as much as a test. ' +
      'To give one assessment its own weight, use ⋯ on its row.</p>';
    Object.keys(def.types).forEach(function (t) { html += row('types', t, GC.TYPE_LABELS[t], '×'); });
    (saved.customTypes || []).forEach(function (ct) {
      var id = 'ct-' + cid + '-' + ct.id;
      html += '<div class="setting-row custom" data-ctype="' + esc(ct.id) + '">' +
        '<input type="text" class="blank name" data-ctype-field="label" value="' + esc(ct.label) + '" placeholder="Type name, e.g. Project" aria-label="Custom type name" autocomplete="off">' +
        '<span class="unit-field">' + settingInput('data-ctype-field="weight"', ct.weight, (ct.label || 'Custom type') + ' weight', id) +
        '<span class="unit">×</span></span>' +
        '<button type="button" class="delete-btn" data-action="delete-type" aria-label="Delete type ' + esc(ct.label || 'untitled') + '">Delete</button></div>';
    });
    html += '<div class="list-actions"><button type="button" class="add-btn" data-action="add-type">+ Add assessment type</button></div></div>';
    html += '<button type="button" class="plain-btn" data-action="reset-settings">Reset weights to defaults</button>';
    region(cid, 'settings').innerHTML = html;
  }

  function updateSettingsInfo(cid) {
    var def = GC.COURSES[cid];
    var w = weightsFor(cid);
    var panel = document.getElementById('panel-' + cid);

    var total = 0;
    def.parts.forEach(function (p) { total += w.components[p]; });
    var totalEl = region(cid, 'weight-total');
    if (totalEl) {
      var off = Math.abs(total - 100) > 1e-9;
      totalEl.textContent = 'Total ' + plainNum(total) + '%' + (off ? '. These should add up to 100%.' : '');
      totalEl.classList.toggle('off', off);
    }

    var derived = panel.querySelector('[data-derived="term"]');
    if (derived) derived.textContent = plainNum(w.components.term);

    each(panel.querySelectorAll('[data-setting], [data-ctype-field="weight"]'), function (input) {
      var v = str(input.value).trim();
      var n = GC.toNumber(v);
      var required = input.hasAttribute('data-ctype-field');
      input.classList.toggle('invalid', (required && v === '') || (v !== '' && (n == null || n < 0)));
    });

    ['final', 'attendance'].forEach(function (slot) {
      var el = panel.querySelector('[data-weight="' + slot + '"]');
      if (el) el.textContent = plainNum(w.components[slot]) + '% of course';
    });
  }

  // --------------------------------------------------------------- refresh

  function refresh(cid) {
    renderResults(cid);
    updateSettingsInfo(cid);
    updateSolver(cid);
  }

  function renderAll() {
    renderTabs();
    panelsEl.innerHTML = visibleCourses().map(panelShell).join('');
    visibleCourses().forEach(function (cid) {
      renderSettings(cid);
      renderAssessments(cid);
      renderCpt(cid);
      renderSingles(cid);
      renderSolver(cid);
      refresh(cid);
    });
    renderMiniBar();
  }

  // ---------------------------------------------------------------- events

  function courseOf(el) {
    var panel = el.closest('[data-course]');
    return panel ? panel.getAttribute('data-course') : null;
  }

  /** Redraws one list and puts focus back on the control that was used. */
  function rerenderKeepingFocus(cid, kind, id, selector) {
    renderList(cid, kind);
    var list = region(cid, kind === 'single' ? 'singles' : listKey(kind));
    var entry = list && list.querySelector('[data-kind="' + kind + '"][data-id="' + CSS.escape(id) + '"]');
    var target = entry && entry.querySelector(selector);
    if (target) target.focus();
  }

  function onEdit(t) {
    var cid = courseOf(t);
    if (!cid) return;
    var c = state.courses[cid];
    var s = solverFor(cid);

    var solverField = t.getAttribute('data-solver');
    if (solverField) {
      if (solverField === 'target') s.target = t.value;
      else if (solverField === 'value') s.values[t.getAttribute('data-part')] = t.value;
      else if (solverField === 'boost') s.afterBoost = t.value === 'after';
      else if (solverField === 'solveFor') s.solveFor = t.value;
      updateSolver(cid);
      return;
    }

    var group = t.getAttribute('data-setting');
    if (group) {
      c.settings[group] = c.settings[group] || {};
      c.settings[group][t.getAttribute('data-key')] = t.value;
      save();
      if (group === 'types') renderAssessments(cid);
      refresh(cid);
      return;
    }

    var ctField = t.getAttribute('data-ctype-field');
    if (ctField) {
      var ct = findCustomType(cid, t.closest('[data-ctype]').getAttribute('data-ctype'));
      if (!ct) return;
      ct[ctField] = t.value;
      save();
      renderAssessments(cid);
      refresh(cid);
      return;
    }

    var entryEl = t.closest('[data-kind]');
    var field = t.getAttribute('data-field');
    if (!entryEl || !field) return;
    var obj = findEntry(cid, entryEl);
    if (!obj) return;
    var kind = entryEl.getAttribute('data-kind');
    var id = entryEl.getAttribute('data-id');

    if (field === 'predicted' || field === 'asPercent') {
      if (field === 'predicted') {
        obj.predicted = t.checked;
        // Nothing to score it out of yet, so a percentage is the natural way to predict it.
        if (obj.predicted && hasNoOutOf(obj)) obj.asPercent = true;
      } else {
        obj.asPercent = t.value === '1';
      }
      save();
      rerenderKeepingFocus(cid, kind, id, field === 'predicted' ? '[data-field="predicted"]' : '[data-field="asPercent"]:checked');
      refresh(cid);
      return;
    }

    if (field === 'counted') obj.disabled = !t.checked;
    else setField(obj, field, t.value);
    save();
    if (field === 'type') {
      // Show the new type's weight as the hint in the weight box.
      var wInput = entryEl.querySelector('[data-field="weight"]');
      if (wInput) wInput.placeholder = plainNum(weightsFor(cid).types[obj.type] || 0);
    }
    updateEntry(cid, entryEl);
    refresh(cid);
  }

  document.addEventListener('input', function (e) {
    if (e.target.matches('input[type="text"]')) onEdit(e.target);
  });
  document.addEventListener('change', function (e) {
    if (e.target.closest('dialog')) return;
    if (e.target.matches('input[type="checkbox"], input[type="radio"], select')) onEdit(e.target);
  });

  function focusNew(container) {
    var el = container && container.lastElementChild;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    var first = el.querySelector('input[type="text"]');
    if (first) first.focus({ preventScroll: true });
  }

  function deleteEntry(cid, entryEl) {
    var c = state.courses[cid];
    var kind = entryEl.getAttribute('data-kind');
    var obj = findEntry(cid, entryEl);
    if (!obj) return;
    var key = listKey(kind);
    var index = c[key].indexOf(obj);
    c[key].splice(index, 1);
    save();
    renderList(cid, kind);
    refresh(cid);
    var name = obj.name.trim() || (kind === 'cpt' ? 'CPT mark' : 'Assessment');
    toast(name + ' deleted', {
      action: 'Undo',
      onAction: function () {
        var list = state.courses[cid] && state.courses[cid][key];
        if (!list) return;
        list.splice(Math.min(index, list.length), 0, obj);
        save();
        if (!region(cid, key)) return;
        renderList(cid, kind);
        refresh(cid);
      }
    });
  }

  document.addEventListener('click', function (e) {
    if (e.target.closest('dialog')) return;

    var tab = e.target.closest('[data-tab]');
    if (tab) { setActive(tab.getAttribute('data-tab')); return; }
    if (e.target.closest('[data-course-action="open"]')) { openCourseDialog(); return; }

    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    var action = btn.getAttribute('data-action');

    if (action === 'export') return exportData();
    if (action === 'import') { fileInput.click(); return; }

    var cid = courseOf(btn);
    if (!cid) return;
    var c = state.courses[cid];

    if (action === 'toggle-options') {
      var entryEl = btn.closest('[data-kind]');
      var key = entryKey(cid, entryEl.getAttribute('data-kind'), entryEl.getAttribute('data-id'));
      var open = !openOptions[key];
      if (open) openOptions[key] = true;
      else delete openOptions[key];
      entryEl.classList.toggle('is-open', open);
      btn.setAttribute('aria-expanded', open);
      var opts = entryEl.querySelector('.entry-options');
      opts.hidden = !open;
      opts.classList.toggle('opening', open);
      return;
    }

    if (action === 'add-assessment' || action === 'add-prediction') {
      var last = c.assessments[c.assessments.length - 1];
      var a = newAssessment(cid, last ? last.type : 'test');
      if (action === 'add-prediction') {
        a.predicted = true;
        a.asPercent = true;
      }
      c.assessments.push(a);
      save();
      renderAssessments(cid);
      refresh(cid);
      focusNew(region(cid, 'assessments'));
      return;
    }

    if (action === 'add-cpt') {
      c.cpt.push(newCpt());
      save();
      renderCpt(cid);
      refresh(cid);
      focusNew(region(cid, 'cpt'));
      return;
    }

    if (action === 'delete-entry') return deleteEntry(cid, btn.closest('[data-kind]'));

    if (action === 'clear-marks') {
      var hasCpt = GC.COURSES[cid].parts.indexOf('cpt') !== -1;
      if (!confirm('Clear your marks in ' + GC.COURSES[cid].name + '? Your assessments' + (hasCpt ? ' and CPT marks' : '') +
        ' go back to the starting list with blank scores, so any you added or changed are replaced. ' +
        'Your final exam, attendance and weights stay.')) return;
      fillStarters(cid, c);
      save();
      renderAssessments(cid);
      renderCpt(cid);
      refresh(cid);
      toast('Marks cleared');
      return;
    }

    if (action === 'add-type') {
      c.settings.customTypes = c.settings.customTypes || [];
      c.settings.customTypes.push({ id: 'ct-' + uid(), label: '', weight: '1' });
      save();
      renderSettings(cid);
      renderAssessments(cid);
      refresh(cid);
      var rows = region(cid, 'settings').querySelectorAll('.setting-row.custom');
      var newest = rows[rows.length - 1];
      if (newest) newest.querySelector('input').focus();
      return;
    }

    if (action === 'delete-type') {
      var typeId = btn.closest('[data-ctype]').getAttribute('data-ctype');
      var ct = findCustomType(cid, typeId);
      var users = c.assessments.filter(function (x) { return x.type === typeId; });
      var typeName = ct && ct.label.trim() ? '"' + ct.label.trim() + '"' : 'this type';
      var msg = 'Delete ' + typeName + '?' +
        (users.length ? ' ' + users.length + ' assessment' + (users.length === 1 ? '' : 's') + ' using it will change to Test.' : '');
      if (!confirm(msg)) return;
      users.forEach(function (x) { x.type = 'test'; });
      c.settings.customTypes = c.settings.customTypes.filter(function (x) { return x.id !== typeId; });
      save();
      renderSettings(cid);
      renderAssessments(cid);
      refresh(cid);
      toast('Type deleted');
      return;
    }

    if (action === 'reset-settings') {
      if (!confirm('Reset the weights for ' + GC.COURSES[cid].name + ' to the defaults? Your own assessment types and per-assessment weights stay.')) return;
      c.settings = { customTypes: c.settings.customTypes || [] };
      save();
      renderSettings(cid);
      renderAssessments(cid);
      refresh(cid);
      toast('Weights reset to defaults');
    }
  });

  // --------------------------------------------------------------- reorder
  // Assessments and CPT marks can be dragged by their grip (mouse or touch),
  // or moved with the arrow keys while the grip has focus. Order has no effect
  // on any mark; it's only how the list reads.

  function entryById(container, id) {
    var els = container.querySelectorAll('.entry');
    for (var i = 0; i < els.length; i++) if (els[i].getAttribute('data-id') === id) return els[i];
    return null;
  }

  /** Puts a course's list in the order given by ids. Returns true if it changed. */
  function applyOrder(cid, kind, ids) {
    var c = state.courses[cid];
    var key = listKey(kind);
    var byId = {};
    c[key].forEach(function (x) { byId[x.id] = x; });
    var next = ids.map(function (id) { return byId[id]; }).filter(Boolean);
    if (next.length !== c[key].length) return false;
    var same = next.every(function (x, i) { return x === c[key][i]; });
    if (same) return false;
    c[key] = next;
    save();
    return true;
  }

  var drag = null;

  function domIds(container) {
    return Array.prototype.map.call(container.querySelectorAll('.entry'), function (el) { return el.getAttribute('data-id'); });
  }

  /** Slides an entry from where it was to where it is now (after a DOM move). */
  function slideFrom(el, oldTop) {
    var delta = oldTop - el.getBoundingClientRect().top;
    if (!delta || !el.animate) return;
    el.animate([{ transform: 'translateY(' + delta + 'px)' }, { transform: 'none' }],
      { duration: 150, easing: 'ease-out' });
  }

  /** Moves the dragged entry to follow the pointer, swapping with neighbours it passes. */
  function dragUpdate() {
    var el = drag.el;
    var top = drag.y - drag.grab;
    var bottom = top + el.offsetHeight;

    // Always move the neighbour, never the dragged entry: taking the dragged
    // entry out of the page, even for a moment, drops the pointer capture.
    var prev = el.previousElementSibling, next = el.nextElementSibling;
    var r;
    if (next && bottom > (r = next.getBoundingClientRect()).top + r.height / 2) {
      drag.list.insertBefore(next, el);
      slideFrom(next, r.top);
    } else if (prev && top < (r = prev.getBoundingClientRect()).top + r.height / 2) {
      drag.list.insertBefore(prev, el.nextElementSibling);
      slideFrom(prev, r.top);
    }
    // Where the entry sits in the list (without the drag offset), then offset it to the pointer.
    var naturalTop = el.getBoundingClientRect().top - drag.shift;
    drag.shift = top - naturalTop;
    el.style.transform = 'translateY(' + drag.shift + 'px)';
  }

  /** Scrolls the page while an entry is held near the top or bottom edge. */
  function dragScroll() {
    if (!drag) return;
    var barBottom = tabsBar.getBoundingClientRect().bottom;
    var edge = 60, speed = 0;
    if (drag.y < barBottom + edge) speed = -Math.min(edge, barBottom + edge - drag.y) / 4;
    else if (drag.y > window.innerHeight - edge) speed = Math.min(edge, drag.y - (window.innerHeight - edge)) / 4;
    if (speed) {
      var before = window.scrollY;
      window.scrollBy(0, speed);
      if (window.scrollY !== before) dragUpdate();
    }
    drag.raf = requestAnimationFrame(dragScroll);
  }

  document.addEventListener('pointerdown', function (e) {
    var handle = e.target.closest('.drag-handle');
    if (!handle || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    var el = handle.closest('.entry');
    e.preventDefault();
    try { handle.setPointerCapture(e.pointerId); } catch (err) { /* not supported */ }
    drag = {
      el: el, list: el.parentNode, cid: courseOf(el), kind: el.getAttribute('data-kind'),
      pointerId: e.pointerId, y: e.clientY, grab: e.clientY - el.getBoundingClientRect().top, shift: 0
    };
    el.classList.add('dragging');
    document.body.classList.add('is-dragging');
    drag.raf = requestAnimationFrame(dragScroll);
  });

  document.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    drag.y = e.clientY;
    dragUpdate();
  });

  function dragEnd(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    var d = drag;
    drag = null;
    cancelAnimationFrame(d.raf);
    d.el.style.transform = '';
    d.el.classList.remove('dragging');
    document.body.classList.remove('is-dragging');
    // Re-render so unnamed entries' labels ("Assessment 3") match their new place.
    if (applyOrder(d.cid, d.kind, domIds(d.list))) renderList(d.cid, d.kind);
  }
  document.addEventListener('pointerup', dragEnd);
  document.addEventListener('pointercancel', dragEnd);

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    var handle = e.target.closest && e.target.closest('.drag-handle');
    if (!handle || drag) return;
    e.preventDefault();
    var entryEl = handle.closest('.entry');
    var cid = courseOf(entryEl);
    var kind = entryEl.getAttribute('data-kind');
    var list = state.courses[cid][listKey(kind)];
    var obj = findEntry(cid, entryEl);
    var from = list.indexOf(obj);
    var to = from + (e.key === 'ArrowUp' ? -1 : 1);
    if (from === -1 || to < 0 || to >= list.length) return;
    list.splice(from, 1);
    list.splice(to, 0, obj);
    save();
    renderList(cid, kind);
    var moved = entryById(region(cid, listKey(kind)), obj.id);
    if (moved) moved.querySelector('.drag-handle').focus();
    toast('Moved to ' + (to + 1) + ' of ' + list.length);
  });

  tabsEl.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    var order = visibleCourses();
    var i = order.indexOf(state.active);
    var n = order.length;
    i = (i + (e.key === 'ArrowRight' ? 1 : n - 1)) % n;
    setActive(order[i], true);
    e.preventDefault();
  });

  // ------------------------------------------------------- courses dialog

  var dialogEl = document.getElementById('courses-dialog');
  var dialogBody = document.getElementById('courses-body');
  var dialogMsg = document.getElementById('courses-msg');

  /** Messages inside the dialog (the toast sits behind it while it's open). */
  var dialogMsgTimer;
  function dialogMessage(text) {
    dialogMsg.textContent = text;
    clearTimeout(dialogMsgTimer);
    if (text) dialogMsgTimer = setTimeout(function () { dialogMsg.textContent = ''; }, 5000);
  }

  function describeCourse(cc) {
    return (cc.cpt ? 'Term, CPT, final exam and attendance' : 'Term, final exam and attendance') +
      (cc.categories ? ', with K/T/C/A marks' : '');
  }

  function optionCheck(name, label, hint) {
    return '<label class="option"><input type="checkbox" name="' + name + '">' +
      '<span><span class="option-label">' + label + '</span><span class="option-hint">' + hint + '</span></span></label>';
  }

  function renderCourseDialog() {
    var html = '<form class="dialog-section" data-course-form novalidate><h3>Add a course</h3>' +
      '<label class="field"><span class="field-label">Course name</span>' +
      '<input type="text" class="blank name" name="name" maxlength="' + COURSE_NAME_MAX + '" autocomplete="off" placeholder="e.g. Chemistry 12"></label>' +
      '<fieldset class="options"><legend class="field-label">It has</legend>' +
      optionCheck('cpt', 'A CPT', 'Term 50%, CPT 15%, final exam 25%, attendance 10%. Without one: term 65%, final 25%, attendance 10%.') +
      optionCheck('categories', 'Knowledge, Thinking, Communication and Application marks', 'Each assessment gets separate K/T/C/A marks, like AP Physics.') +
      optionCheck('ap', 'The AP boost', 'Your mark is multiplied by 1.05, up to 100%.') +
      '</fieldset>' +
      '<p class="hint">You can change weights afterwards under Weights and assessment types. ' +
      'The CPT and K/T/C/A choices can\'t be changed once the course is made.</p>' +
      '<button type="submit" class="plain-btn primary">Add course</button></form>';

    if (state.customCourses.length) {
      html += '<section class="dialog-section"><h3>Your courses</h3>' + state.customCourses.map(function (cc) {
        return '<div class="course-row" data-cc="' + esc(cc.id) + '">' +
          '<input type="text" class="blank name" data-cc-field="name" value="' + esc(cc.name) + '" maxlength="' + COURSE_NAME_MAX + '"' +
          ' aria-label="Course name" autocomplete="off">' +
          '<label class="option inline"><input type="checkbox" data-cc-field="ap"' + (cc.ap ? ' checked' : '') + '> AP boost</label>' +
          '<button type="button" class="delete-btn" data-course-action="delete" aria-label="Delete ' + esc(cc.name) + '">Delete</button>' +
          '<p class="course-desc">' + esc(describeCourse(cc)) + '</p></div>';
      }).join('') + '</section>';
    }

    html += '<section class="dialog-section"><h3>Built-in courses</h3>' +
      '<p class="hint">Untick a course you don\'t take to hide it. Its marks are kept, so ticking it again brings everything back.</p>' +
      GC.COURSE_ORDER.map(function (cid) {
        return '<label class="option course-row"><input type="checkbox" data-builtin="' + cid + '"' +
          (state.hidden.indexOf(cid) === -1 ? ' checked' : '') + '> ' + esc(GC.COURSES[cid].name) + '</label>';
      }).join('') + '</section>';
    dialogBody.innerHTML = html;
  }

  function openCourseDialog() {
    dialogMessage('');
    renderCourseDialog();
    dialogEl.showModal();
  }

  /** After a course is added, removed, hidden or changed: keep the active tab valid and redraw. */
  function coursesChanged(preferred) {
    var visible = visibleCourses();
    if (preferred && visible.indexOf(preferred) !== -1) state.active = preferred;
    else if (visible.indexOf(state.active) === -1) state.active = visible[0];
    save();
    renderAll();
  }

  function addCourse(form) {
    var nameInput = form.elements.name;
    var name = nameInput.value.trim();
    if (!name) {
      nameInput.classList.add('invalid');
      nameInput.focus();
      dialogMessage('Give the course a name.');
      return;
    }
    var cc = {
      id: 'cc-' + uid(), name: name.slice(0, COURSE_NAME_MAX),
      ap: form.elements.ap.checked, cpt: form.elements.cpt.checked, categories: form.elements.categories.checked
    };
    state.customCourses.push(cc);
    GC.COURSES[cc.id] = GC.customCourse(cc);
    state.courses[cc.id] = blankCourse();
    coursesChanged(cc.id);
    dialogEl.close();
    toast(cc.name + ' added');
  }

  function renameCourse(cc, value) {
    cc.name = value.trim().slice(0, COURSE_NAME_MAX) || 'Untitled course';
    var def = GC.COURSES[cc.id];
    def.name = def.shortName = cc.name;
    var tab = document.getElementById('tab-' + cc.id);
    var title = document.getElementById('course-title-' + cc.id);
    if (tab) tab.textContent = cc.name;
    if (title) title.textContent = cc.name;
    save();
    renderMiniBar();
  }

  function deleteCourse(cc) {
    if (visibleCourses().length === 1) {
      dialogMessage('You need at least one course showing. Show or add another course first.');
      return;
    }
    if (!confirm('Delete ' + cc.name + ' and all its marks? This can\'t be undone.')) return;
    state.customCourses = state.customCourses.filter(function (x) { return x !== cc; });
    delete state.courses[cc.id];
    delete GC.COURSES[cc.id];
    delete solverState[cc.id];
    coursesChanged();
    renderCourseDialog();
    dialogMessage(cc.name + ' deleted.');
  }

  function setBuiltInShown(cid, shown, checkbox) {
    if (!shown && visibleCourses().length === 1) {
      checkbox.checked = true;
      dialogMessage('You need at least one course showing. Add a course before hiding this one.');
      return;
    }
    state.hidden = GC.COURSE_ORDER.filter(function (id) {
      return id === cid ? !shown : state.hidden.indexOf(id) !== -1;
    });
    coursesChanged(shown ? cid : null);
    dialogMessage(GC.COURSES[cid].name + (shown ? ' is showing again.' : ' is hidden. Its marks are kept.'));
  }

  dialogEl.addEventListener('submit', function (e) {
    e.preventDefault();
    addCourse(e.target);
  });

  dialogEl.addEventListener('input', function (e) {
    var t = e.target;
    if (t.name === 'name') t.classList.remove('invalid');
    if (t.getAttribute('data-cc-field') === 'name') {
      var cc = findCustomCourse(t.closest('[data-cc]').getAttribute('data-cc'));
      if (cc) renameCourse(cc, t.value);
    }
  });

  dialogEl.addEventListener('change', function (e) {
    var t = e.target;
    var field = t.getAttribute('data-cc-field');
    var cc = field ? findCustomCourse(t.closest('[data-cc]').getAttribute('data-cc')) : null;
    if (field === 'name' && cc) {
      t.value = cc.name; // a blank name becomes "Untitled course"
    } else if (field === 'ap' && cc) {
      cc.ap = t.checked;
      GC.COURSES[cc.id].ap = cc.ap;
      coursesChanged();
    } else if (t.hasAttribute('data-builtin')) {
      setBuiltInShown(t.getAttribute('data-builtin'), t.checked, t);
    }
  });

  dialogEl.addEventListener('click', function (e) {
    if (e.target === dialogEl) { dialogEl.close(); return; } // backdrop
    var btn = e.target.closest('[data-course-action]');
    if (!btn) return;
    var action = btn.getAttribute('data-course-action');
    if (action === 'close') dialogEl.close();
    if (action === 'delete') {
      var cc = findCustomCourse(btn.closest('[data-cc]').getAttribute('data-cc'));
      if (cc) deleteCourse(cc);
    }
  });

  // --------------------------------------------------------- export/import

  function exportData() {
    var payload = {
      app: 'grade-calculator', version: 1, exportedAt: new Date().toISOString(),
      courses: state.courses, customCourses: state.customCourses, hidden: state.hidden
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var d = new Date();
    var stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    var a = document.createElement('a');
    a.href = url;
    a.download = 'grade-calculator-backup-' + stamp + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('Backup exported');
  }

  fileInput.addEventListener('change', function () {
    var file = fileInput.files && fileInput.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try { parsed = JSON.parse(reader.result); } catch (e) { parsed = null; }
      fileInput.value = '';
      if (!isObj(parsed) || !isObj(parsed.courses)) {
        toast('That file isn\'t a Grade Calculator backup.');
        return;
      }
      if (!confirm('Replace all marks on this device with the marks in this backup?')) return;
      state = normalizeState({ active: state.active, courses: parsed.courses, customCourses: parsed.customCourses, hidden: parsed.hidden });
      save();
      renderAll();
      toast('Backup imported');
    };
    reader.onerror = function () { fileInput.value = ''; toast('That file couldn\'t be read.'); };
    reader.readAsText(file);
  });

  // ----------------------------------------------------------------- start

  renderAll();
})();
