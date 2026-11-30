// Ratings, flags and keywords in the library: the filter bar, the marks on photos, the dialog and the keys (Shift+1 to 5 rate, Shift+0 clears the rating,
// Shift+P picks, Shift+X rejects, Shift+U clears the flag, for the open photo). The data and the XMP sidecar are in core/marks.js and library/library.js.

import { marksOf, stars, parseKeywords, matchesFilter, isFiltering, allKeywords, hasMarks } from '../core/marks.js';
import { tr } from '../i18n.js';

export function initMarks({ $, state, renderLibrary, typing }) {
  state.filter = { minRating: 0, flag: '', text: '' };

  // The photos that pass the filter.
  const applyFilter = (photos) => (isFiltering(state.filter) ? photos.filter((p) => matchesFilter(p, state.filter)) : photos);

  // What a photo shows in the library: its stars and flag.
  function badge(photo) {
    const m = marksOf(photo);
    if (!hasMarks(m)) return null;
    const span = document.createElement('span');
    span.className = `marks${m.flag ? ` ${m.flag}` : ''}`;
    const flag = m.flag === 'pick' ? '⚑ ' : m.flag === 'reject' ? '⊘ ' : '';
    span.textContent = `${flag}${stars(m.rating)}`.trim();
    span.title = [m.rating ? tr('rating_star_value', { rating: m.rating, value: m.rating === 1 ? '' : 's' }) : '', m.flag === 'pick' ? tr('picked') : m.flag === 'reject' ? tr('rejected') : '', m.keywords.join(', ')].filter(Boolean).join(' · ');
    return span;
  }

  // What shows over a photo's thumbnail when the pointer is on it (or something in it has the keyboard focus): a checkbox at the top left that picks the photo (clear it to
  // un-pick), and five stars along the bottom: click a star to rate, click the star that is lit to clear the rating. A picked photo keeps its checkbox shown.
  function rater(photo) {
    const m = marksOf(photo);
    const layer = document.createElement('div');
    layer.className = `rate-layer${m.flag === 'pick' ? ' picked' : ''}`;
    layer.onclick = (e) => e.stopPropagation();
    layer.ondblclick = (e) => e.stopPropagation();
    const pick = document.createElement('label');
    pick.className = 'pick';
    pick.title = m.flag === 'pick' ? tr('picked_click_to_un_pick') : m.flag === 'reject' ? tr('rejected_click_to_pick') : tr('pick_this_photo');
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: m.flag === 'pick' });
    box.setAttribute('aria-label', tr('picked_name', { name: photo.name }));
    box.onchange = () => setFlag(photo, box.checked ? 'pick' : null);
    pick.append(box);
    const wrap = document.createElement('div');
    wrap.className = 'rate';
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', tr('rating_of_name', { name: photo.name }));
    // (the highest star first: the stars before the hovered one light up with it, by the sibling rule in the style sheet)
    for (let n = 5; n >= 1; n--) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `star${n <= m.rating ? ' on' : ''}`;
      b.textContent = '★';
      b.setAttribute('aria-label', tr('n_star_value', { n, value: n === 1 ? '' : 's' }));
      b.setAttribute('aria-pressed', String(n === m.rating));
      b.title = n === m.rating ? tr('click_to_clear_the_rating') : tr('n_star_value', { n, value: n === 1 ? '' : 's' });
      b.onclick = () => setRating(photo, n === m.rating ? 0 : n);
      wrap.append(b);
    }
    layer.append(pick, wrap);
    return layer;
  }

  async function change(photo, patch) {
    if (!state.lib || !photo) return;
    await state.lib.setMarks(photo, { ...marksOf(photo), ...patch });
    renderKeywordList();
    renderLibrary();
  }

  const setRating = (photo, rating) => change(photo, { rating });
  const setFlag = (photo, flag) => change(photo, { flag });

  // ------------------------------------------------------------ dialog
  let editing = null;
  let draftRating = 0;

  function showStars() {
    for (const b of document.querySelectorAll('#marks-stars button')) b.classList.toggle('on', +b.dataset.n <= draftRating);
  }

  function openMarks(photo) {
    const m = marksOf(photo);
    editing = photo;
    draftRating = m.rating;
    $('marks-title').textContent = tr('rating_flag_and_keywords_name', { name: photo.name });
    $('marks-flag').value = m.flag || '';
    $('marks-keywords').value = m.keywords.join(', ');
    showStars();
    renderKeywordList();
    $('marks-dialog').showModal();
    $('marks-keywords').focus();
  }

  for (const b of document.querySelectorAll('#marks-stars button')) {
    b.onclick = () => {
      draftRating = draftRating === +b.dataset.n ? 0 : +b.dataset.n;
      showStars();
    };
  }
  $('marks-clear-rating').onclick = () => {
    draftRating = 0;
    showStars();
  };
  // Enter in the keywords saves (the form's default button would be Cancel, the first one).
  $('marks-keywords').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    $('marks-dialog').querySelector('button[value="ok"]').click();
  });
  $('marks-dialog').addEventListener('close', async () => {
    const photo = editing;
    editing = null;
    if (!photo || $('marks-dialog').returnValue !== 'ok') return;
    await change(photo, { rating: draftRating, flag: $('marks-flag').value || null, keywords: parseKeywords($('marks-keywords').value) });
  });

  // ------------------------------------------------------------ filter
  function renderKeywordList() {
    const words = state.lib ? allKeywords(state.lib.photos) : [];
    $('keyword-list').replaceChildren(...words.map((w) => Object.assign(document.createElement('option'), { value: w })));
  }

  const readFilter = () => {
    state.filter = { minRating: +$('filter-rating').value, flag: $('filter-flag').value, text: $('filter-text').value };
    $('filter-clear').hidden = !isFiltering(state.filter);
    renderLibrary();
  };
  $('filter-rating').onchange = readFilter;
  $('filter-flag').onchange = readFilter;
  $('filter-text').oninput = readFilter;
  $('filter-clear').onclick = () => {
    $('filter-rating').value = '0';
    $('filter-flag').value = '';
    $('filter-text').value = '';
    readFilter();
  };

  // ------------------------------------------------------------ keys
  document.addEventListener('keydown', (e) => {
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || typing(document.activeElement)) return;
    if (document.querySelector('dialog[open]')) return;
    const photo = state.current && state.current.photo;
    if (!photo) return;
    const digit = /^Digit([0-5])$/.exec(e.code);
    if (digit) setRating(photo, +digit[1]);
    else if (e.code === 'KeyP') setFlag(photo, marksOf(photo).flag === 'pick' ? null : 'pick');
    else if (e.code === 'KeyX') setFlag(photo, marksOf(photo).flag === 'reject' ? null : 'reject');
    else if (e.code === 'KeyU') setFlag(photo, null);
    else return;
    e.preventDefault();
  });

  return { applyFilter, badge, rater, openMarks, renderKeywordList, isFiltering: () => isFiltering(state.filter) };
}
