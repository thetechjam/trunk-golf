import { formatMoney, formatSignedMoney } from '../games/payments';
import {
  BLIND_WOLF_POINTS,
  LONE_WOLF_POINTS,
  MAX_WOLF_POINTS,
  nassauResult,
  parseNonNegInt,
  wolfHolePoints,
  wolfResult,
  type NassauMode,
  type NassauOutcome,
  type SideCalcResult,
  type WolfChoice,
  type WolfHoleResult,
} from './sideCalc';

/**
 * Plain-DOM Nassau and Wolf side-game calculators mounted on /games/nassau/
 * and /games/wolf/ when `#side-calc[data-game="…"]` is present.
 *
 * Progressive enhancement: the form starts `hidden` in HTML and is unhidden on
 * mount, leaving a clear `<noscript>` note if JavaScript is off. Zero React,
 * zero storage, zero fetch.
 */

const DEFAULT_NAMES = ['Al', 'Bo', 'Cy', 'Di'] as const;

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  attrs?: Record<string, string>,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}

function radioOption(
  doc: Document,
  name: string,
  value: string,
  label: string,
  checked = false
): HTMLLabelElement {
  const input = el(doc, 'input', { type: 'radio', name, value });
  input.checked = checked;
  return el(doc, 'label', { class: 'side-radio' }, input, el(doc, 'span', undefined, label));
}

function renderResult(
  doc: Document,
  out: HTMLElement,
  copyBtn: HTMLButtonElement,
  statusEl: HTMLElement,
  result: SideCalcResult,
  caption: string,
  showPoints: boolean
): string {
  statusEl.textContent = '';
  if (result.kind === 'invalid') {
    copyBtn.hidden = true;
    out.replaceChildren(el(doc, 'p', { class: 'calc-error' }, result.message));
    return '';
  }

  const headers = showPoints
    ? [
        el(doc, 'th', { scope: 'col' }, 'Player'),
        el(doc, 'th', { scope: 'col' }, 'Points'),
        el(doc, 'th', { scope: 'col' }, 'Net'),
      ]
    : [el(doc, 'th', { scope: 'col' }, 'Player'), el(doc, 'th', { scope: 'col' }, 'Net')];

  const rows = result.nets.map((p) => {
    const cells: HTMLElement[] = [el(doc, 'th', { scope: 'row' }, p.name)];
    if (showPoints) cells.push(el(doc, 'td', undefined, String(p.points ?? 0)));
    cells.push(el(doc, 'td', undefined, formatSignedMoney(p.amount)));
    return el(doc, 'tr', undefined, ...cells);
  });

  const table = el(
    doc,
    'div',
    { class: 'table-wrap' },
    el(
      doc,
      'table',
      { class: 'nets' },
      el(doc, 'caption', undefined, caption),
      el(doc, 'thead', undefined, el(doc, 'tr', undefined, ...headers)),
      el(doc, 'tbody', undefined, ...rows)
    )
  );

  let payBlock: HTMLElement;
  if (result.payments.length === 0) {
    payBlock = el(doc, 'p', undefined, 'Everyone is even. Nobody pays anybody.');
  } else {
    const n = result.payments.length;
    const ul = el(
      doc,
      'ul',
      { class: 'payments' },
      ...result.payments.map((t) =>
        el(doc, 'li', undefined, `${t.from} pays ${t.to} `, el(doc, 'b', undefined, formatMoney(t.amount)))
      )
    );
    payBlock = el(
      doc,
      'div',
      undefined,
      el(doc, 'p', undefined, `${n} ${n === 1 ? 'payment settles' : 'payments settle'} it:`),
      ul
    );
  }

  out.replaceChildren(table, payBlock);
  copyBtn.hidden = false;
  return result.summary;
}

function wireCopy(
  doc: Document,
  copyBtn: HTMLButtonElement,
  statusEl: HTMLElement,
  getSummary: () => string,
  getRevision: () => number
): void {
  copyBtn.addEventListener('click', () => {
    const text = getSummary();
    if (!text) return;
    const revision = getRevision();
    const done = () => {
      if (revision !== getRevision()) return;
      statusEl.textContent = 'Copied.';
    };
    const failed = () => {
      if (revision !== getRevision()) return;
      statusEl.textContent = 'Couldn’t copy. Select the result and copy it instead.';
    };
    const clip = doc.defaultView?.navigator.clipboard;
    if (!clip?.writeText) {
      failed();
      return;
    }
    clip.writeText(text).then(done, failed);
  });
}

function mountNassau(doc: Document, form: HTMLFormElement): void {
  let mode: NassauMode = '1v1';
  const sideANames = [DEFAULT_NAMES[0], DEFAULT_NAMES[1]] as [string, string];
  const sideBNames = [DEFAULT_NAMES[2], DEFAULT_NAMES[3]] as [string, string];
  // 1v1 starts cleanly as Al vs Bo; 2v2 starts as Al & Bo vs Cy & Di.
  let oneVOneBName: string = DEFAULT_NAMES[1];
  let summary = '';
  let resultRevision = 0;

  const modeFieldset = el(
    doc,
    'fieldset',
    { class: 'side-fieldset side-segmented' },
    el(doc, 'legend', undefined, 'Match format'),
    el(
      doc,
      'div',
      { class: 'side-radio-row' },
      radioOption(doc, 'nassau-mode', '1v1', '1v1', true),
      radioOption(doc, 'nassau-mode', '2v2', '2v2', false)
    )
  );

  const stakeInput = el(doc, 'input', {
    id: 'nassau-stake',
    type: 'text',
    inputmode: 'decimal',
    autocomplete: 'off',
    value: '5',
    'data-field': 'stake',
  });
  const stakeGroup = el(
    doc,
    'div',
    { class: 'side-field' },
    el(doc, 'label', { for: 'nassau-stake' }, 'Stake per bet ($)'),
    stakeInput
  );

  const playersWrap = el(doc, 'div', { class: 'side-players' });

  const makeBetFieldset = (key: 'front' | 'back' | 'overall', legend: string) =>
    el(
      doc,
      'fieldset',
      { class: 'side-fieldset side-bet', 'data-field': key },
      el(doc, 'legend', undefined, legend),
      el(
        doc,
        'div',
        { class: 'side-radio-row' },
        radioOption(doc, `nassau-${key}`, 'A', 'Side A', false),
        radioOption(doc, `nassau-${key}`, 'halved', 'Halved', false),
        radioOption(doc, `nassau-${key}`, 'B', 'Side B', false)
      )
    );

  const frontFs = makeBetFieldset('front', 'Front 9');
  const backFs = makeBetFieldset('back', 'Back 9');
  const overallFs = makeBetFieldset('overall', 'Overall 18');

  const nineNote = el(
    doc,
    'p',
    { class: 'fine side-hint' },
    'Playing 9 holes? Pick Front 9 and mark Back 9 and Overall as Halved.'
  );

  const pressesAInput = el(doc, 'input', {
    id: 'nassau-presses-a',
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'off',
    value: '0',
    'data-field': 'pressesA',
  });
  const pressesBInput = el(doc, 'input', {
    id: 'nassau-presses-b',
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'off',
    value: '0',
    'data-field': 'pressesB',
  });
  const pressesFs = el(
    doc,
    'fieldset',
    { class: 'side-fieldset' },
    el(doc, 'legend', undefined, 'Presses won (same stake per bet)'),
    el(
      doc,
      'div',
      { class: 'side-grid-2' },
      el(
        doc,
        'div',
        { class: 'side-field' },
        el(doc, 'label', { for: 'nassau-presses-a' }, 'Side A presses won'),
        pressesAInput
      ),
      el(
        doc,
        'div',
        { class: 'side-field' },
        el(doc, 'label', { for: 'nassau-presses-b' }, 'Side B presses won'),
        pressesBInput
      )
    )
  );

  const submitBtn = el(doc, 'button', { type: 'submit', class: 'primary' }, 'Calculate');
  const out = el(doc, 'div', { class: 'calc-out', id: 'side-calc-out', 'aria-live': 'polite' });
  const copyBtn = el(doc, 'button', { type: 'button', id: 'side-calc-copy' }, 'Copy summary');
  copyBtn.hidden = true;
  const statusEl = el(doc, 'p', {
    class: 'fine',
    id: 'side-calc-status',
    role: 'status',
    'aria-live': 'polite',
  });

  const clearOutput = () => {
    resultRevision += 1;
    for (const node of form.querySelectorAll('[aria-invalid="true"]')) {
      node.removeAttribute('aria-invalid');
    }
    if (!out.hasChildNodes() && copyBtn.hidden && !statusEl.textContent) return;
    out.replaceChildren();
    copyBtn.hidden = true;
    statusEl.textContent = '';
    summary = '';
  };

  const readPlayerInputs = () => {
    if (mode === '1v1') {
      const a0 = playersWrap.querySelector<HTMLInputElement>('[data-field="sideA-0"]');
      const b0 = playersWrap.querySelector<HTMLInputElement>('[data-field="sideB-0"]');
      if (a0) sideANames[0] = a0.value;
      if (b0) oneVOneBName = b0.value;
    } else {
      const a0 = playersWrap.querySelector<HTMLInputElement>('[data-field="sideA-0"]');
      const a1 = playersWrap.querySelector<HTMLInputElement>('[data-field="sideA-1"]');
      const b0 = playersWrap.querySelector<HTMLInputElement>('[data-field="sideB-0"]');
      const b1 = playersWrap.querySelector<HTMLInputElement>('[data-field="sideB-1"]');
      if (a0) sideANames[0] = a0.value;
      if (a1) sideANames[1] = a1.value;
      if (b0) sideBNames[0] = b0.value;
      if (b1) sideBNames[1] = b1.value;
    }
  };

  const drawPlayers = () => {
    const makeNameField = (id: string, label: string, field: string, value: string) => {
      const input = el(doc, 'input', {
        id,
        type: 'text',
        autocomplete: 'off',
        autocapitalize: 'words',
        value,
        'data-field': field,
      });
      return el(doc, 'div', { class: 'side-field' }, el(doc, 'label', { for: id }, label), input);
    };

    if (mode === '1v1') {
      playersWrap.replaceChildren(
        el(
          doc,
          'div',
          { class: 'side-grid-2' },
          makeNameField('nassau-a-1', 'Side A player', 'sideA-0', sideANames[0]),
          makeNameField('nassau-b-1', 'Side B player', 'sideB-0', oneVOneBName)
        )
      );
    } else {
      playersWrap.replaceChildren(
        el(
          doc,
          'div',
          { class: 'side-grid-2' },
          el(
            doc,
            'fieldset',
            { class: 'side-fieldset side-team' },
            el(doc, 'legend', undefined, 'Side A'),
            makeNameField('nassau-a-1', 'Side A player 1', 'sideA-0', sideANames[0]),
            makeNameField('nassau-a-2', 'Side A player 2', 'sideA-1', sideANames[1])
          ),
          el(
            doc,
            'fieldset',
            { class: 'side-fieldset side-team' },
            el(doc, 'legend', undefined, 'Side B'),
            makeNameField('nassau-b-1', 'Side B player 1', 'sideB-0', sideBNames[0]),
            makeNameField('nassau-b-2', 'Side B player 2', 'sideB-1', sideBNames[1])
          )
        )
      );
    }
  };

  const selectedOutcome = (key: 'front' | 'back' | 'overall'): NassauOutcome | null => {
    const checked = form.querySelector<HTMLInputElement>(`input[name="nassau-${key}"]:checked`);
    return checked ? (checked.value as NassauOutcome) : null;
  };

  modeFieldset.addEventListener('change', () => {
    const picked = form.querySelector<HTMLInputElement>('input[name="nassau-mode"]:checked')?.value;
    if (picked !== '1v1' && picked !== '2v2') return;
    if (picked === mode) return;
    readPlayerInputs();
    mode = picked;
    drawPlayers();
    clearOutput();
  });

  form.addEventListener('input', clearOutput);
  form.addEventListener('change', clearOutput);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    resultRevision += 1;
    readPlayerInputs();
    for (const node of form.querySelectorAll('[aria-invalid="true"]')) {
      node.removeAttribute('aria-invalid');
    }

    const res = nassauResult({
      mode,
      stake: stakeInput.value,
      sideA: mode === '1v1' ? [sideANames[0]] : [sideANames[0], sideANames[1]],
      sideB: mode === '1v1' ? [oneVOneBName] : [sideBNames[0], sideBNames[1]],
      front: selectedOutcome('front'),
      back: selectedOutcome('back'),
      overall: selectedOutcome('overall'),
      pressesA: pressesAInput.value,
      pressesB: pressesBInput.value,
    });

    if (res.kind === 'invalid') {
      for (const f of res.fields) {
        form.querySelector(`[data-field="${f}"]`)?.setAttribute('aria-invalid', 'true');
      }
    }

    summary = renderResult(doc, out, copyBtn, statusEl, res, 'Each player’s Nassau net', false);
  });

  wireCopy(doc, copyBtn, statusEl, () => summary, () => resultRevision);

  drawPlayers();
  form.replaceChildren(
    el(doc, 'div', { class: 'side-top-row' }, modeFieldset, stakeGroup),
    playersWrap,
    el(doc, 'div', { class: 'side-bets' }, frontFs, backFs, overallFs),
    nineNote,
    pressesFs,
    el(doc, 'div', { class: 'calc-actions' }, submitBtn),
    out,
    el(doc, 'div', { class: 'calc-actions' }, copyBtn),
    statusEl
  );
  form.hidden = false;
}

interface WolfHistoryEntry {
  deltas: number[];
  prevWolf: number;
}

function mountWolf(doc: Document, form: HTMLFormElement): void {
  let playerCount: 3 | 4 = 4;
  const names: string[] = [...DEFAULT_NAMES];
  const points = ['0', '0', '0', '0'];
  let activeWolf = 0;
  let history: WolfHistoryEntry[] = [];
  let summary = '';
  let resultRevision = 0;

  const countFieldset = el(
    doc,
    'fieldset',
    { class: 'side-fieldset side-segmented' },
    el(doc, 'legend', undefined, 'Players'),
    el(
      doc,
      'div',
      { class: 'side-radio-row' },
      radioOption(doc, 'wolf-count', '3', '3 players', false),
      radioOption(doc, 'wolf-count', '4', '4 players', true)
    )
  );

  const stakeInput = el(doc, 'input', {
    id: 'wolf-stake',
    type: 'text',
    inputmode: 'decimal',
    autocomplete: 'off',
    value: '2',
    'data-field': 'stake',
  });
  const stakeGroup = el(
    doc,
    'div',
    { class: 'side-field' },
    el(doc, 'label', { for: 'wolf-stake' }, 'Stake per point ($)'),
    stakeInput
  );

  const rowsHead = el(
    doc,
    'div',
    { class: 'side-wolf-head', 'aria-hidden': 'true' },
    el(doc, 'span', undefined, 'Player'),
    el(doc, 'span', undefined, 'Total points')
  );
  const rowsWrap = el(doc, 'div', { class: 'side-wolf-rows' });

  const wolfSelect = el(doc, 'select', { id: 'wolf-current' });
  const partnerSelect = el(doc, 'select', { id: 'wolf-partner' });
  const partnerField = el(
    doc,
    'div',
    { class: 'side-field' },
    el(doc, 'label', { for: 'wolf-partner' }, 'Wolf’s partner'),
    partnerSelect
  );

  const choiceFs = el(
    doc,
    'fieldset',
    { class: 'side-fieldset' },
    el(doc, 'legend', undefined, 'Wolf choice'),
    el(
      doc,
      'div',
      { class: 'side-radio-row' },
      radioOption(doc, 'wolf-choice', 'partner', 'Partner', true),
      radioOption(doc, 'wolf-choice', 'lone', `Lone Wolf (${LONE_WOLF_POINTS} pts)`, false),
      radioOption(doc, 'wolf-choice', 'blind', `Blind Wolf (${BLIND_WOLF_POINTS} pts)`, false)
    )
  );

  const resultFs = el(
    doc,
    'fieldset',
    { class: 'side-fieldset' },
    el(doc, 'legend', undefined, 'Hole result'),
    el(
      doc,
      'div',
      { class: 'side-radio-row' },
      radioOption(doc, 'wolf-result', 'wolf', 'Wolf won', true),
      radioOption(doc, 'wolf-result', 'opponents', 'Opponents won', false),
      radioOption(doc, 'wolf-result', 'push', 'Push', false)
    )
  );

  const addHoleBtn = el(doc, 'button', { type: 'button', id: 'wolf-add-hole' }, 'Add hole');
  const undoHoleBtn = el(doc, 'button', { type: 'button', id: 'wolf-undo-hole' }, 'Undo last hole');
  undoHoleBtn.disabled = true;
  const undoNote = el(doc, 'p', {
    class: 'fine wolf-undo-note',
    id: 'wolf-undo-note',
    'aria-live': 'polite',
  });

  const holeHelperFs = el(
    doc,
    'fieldset',
    { class: 'side-fieldset wolf-hole' },
    el(doc, 'legend', undefined, 'Add a hole (optional)'),
    el(
      doc,
      'div',
      { class: 'side-grid-2' },
      el(
        doc,
        'div',
        { class: 'side-field' },
        el(doc, 'label', { for: 'wolf-current' }, 'Current Wolf'),
        wolfSelect
      ),
      partnerField
    ),
    choiceFs,
    resultFs,
    el(doc, 'div', { class: 'calc-actions' }, addHoleBtn, undoHoleBtn),
    undoNote
  );

  const submitBtn = el(doc, 'button', { type: 'submit', class: 'primary' }, 'Settle up');
  const out = el(doc, 'div', { class: 'calc-out', id: 'side-calc-out', 'aria-live': 'polite' });
  const copyBtn = el(doc, 'button', { type: 'button', id: 'side-calc-copy' }, 'Copy summary');
  copyBtn.hidden = true;
  const statusEl = el(doc, 'p', {
    class: 'fine',
    id: 'side-calc-status',
    role: 'status',
    'aria-live': 'polite',
  });

  const clearOutput = () => {
    resultRevision += 1;
    for (const node of form.querySelectorAll('[aria-invalid="true"]')) {
      node.removeAttribute('aria-invalid');
    }
    if (!out.hasChildNodes() && copyBtn.hidden && !statusEl.textContent) return;
    out.replaceChildren();
    copyBtn.hidden = true;
    statusEl.textContent = '';
    summary = '';
  };

  const labelFor = (idx: number) => names[idx].trim() || `Player ${idx + 1}`;

  const syncChoiceVisibility = () => {
    const choice = form.querySelector<HTMLInputElement>('input[name="wolf-choice"]:checked')?.value;
    const isPartner = choice === 'partner';
    partnerField.hidden = !isPartner;
    partnerSelect.disabled = !isPartner;
  };

  const syncSelectors = () => {
    const prevPartner = Number(partnerSelect.value);
    wolfSelect.replaceChildren(
      ...Array.from({ length: playerCount }, (_, i) => {
        const opt = el(doc, 'option', { value: String(i) }, labelFor(i));
        if (i === activeWolf) opt.selected = true;
        return opt;
      })
    );
    wolfSelect.value = String(activeWolf);

    const partnerIndices = Array.from({ length: playerCount }, (_, i) => i).filter(
      (i) => i !== activeWolf
    );
    const nextPartner = partnerIndices.includes(prevPartner) ? prevPartner : partnerIndices[0];
    partnerSelect.replaceChildren(
      ...partnerIndices.map((i) => {
        const opt = el(doc, 'option', { value: String(i) }, labelFor(i));
        if (i === nextPartner) opt.selected = true;
        return opt;
      })
    );
    partnerSelect.value = String(nextPartner);
    syncChoiceVisibility();
  };

  const readRows = () => {
    for (let i = 0; i < playerCount; i += 1) {
      const nameInput = rowsWrap.querySelector<HTMLInputElement>(`[data-field="name-${i}"]`);
      const ptsInput = rowsWrap.querySelector<HTMLInputElement>(`[data-field="points-${i}"]`);
      if (nameInput) names[i] = nameInput.value;
      if (ptsInput) points[i] = ptsInput.value;
    }
  };

  const drawRows = () => {
    rowsWrap.replaceChildren(
      ...Array.from({ length: playerCount }, (_, i) => {
        const n = i + 1;
        const nameId = `wolf-name-${n}`;
        const ptsId = `wolf-points-${n}`;
        const nameInput = el(doc, 'input', {
          id: nameId,
          type: 'text',
          autocomplete: 'off',
          autocapitalize: 'words',
          value: names[i],
          'data-field': `name-${i}`,
        });
        const ptsInput = el(doc, 'input', {
          id: ptsId,
          type: 'text',
          inputmode: 'numeric',
          autocomplete: 'off',
          value: points[i],
          'data-field': `points-${i}`,
        });
        nameInput.addEventListener('input', () => {
          names[i] = nameInput.value;
          syncSelectors();
          clearOutput();
        });
        ptsInput.addEventListener('input', () => {
          points[i] = ptsInput.value;
          history = [];
          undoHoleBtn.disabled = true;
          undoNote.textContent =
            'Points edited directly — undo is disabled until you add a new hole.';
          clearOutput();
        });
        return el(
          doc,
          'div',
          { class: 'side-wolf-row' },
          el(doc, 'label', { class: 'sr-only', for: nameId }, `Player ${n} name`),
          nameInput,
          el(doc, 'label', { class: 'sr-only', for: ptsId }, `Player ${n} points`),
          ptsInput
        );
      })
    );
  };

  countFieldset.addEventListener('change', () => {
    const picked = Number(
      form.querySelector<HTMLInputElement>('input[name="wolf-count"]:checked')?.value
    );
    if (picked !== 3 && picked !== 4) return;
    if (picked === playerCount) return;
    readRows();
    const hadHistory = history.length > 0;
    playerCount = picked;
    activeWolf = activeWolf % playerCount;
    history = [];
    undoHoleBtn.disabled = true;
    undoNote.textContent = hadHistory
      ? 'Player count changed — undo history reset.'
      : '';
    drawRows();
    syncSelectors();
    clearOutput();
  });

  stakeInput.addEventListener('input', clearOutput);

  wolfSelect.addEventListener('change', () => {
    activeWolf = Number(wolfSelect.value) % playerCount;
    syncSelectors();
  });

  choiceFs.addEventListener('change', syncChoiceVisibility);

  addHoleBtn.addEventListener('click', () => {
    readRows();
    const parsedPoints: number[] = [];
    const badFields: string[] = [];
    for (let i = 0; i < playerCount; i += 1) {
      const parsed = parseNonNegInt(points[i]);
      if (parsed == null || parsed > MAX_WOLF_POINTS) badFields.push(`points-${i}`);
      else parsedPoints.push(parsed);
    }
    if (badFields.length > 0) {
      resultRevision += 1;
      for (const f of badFields) {
        form.querySelector(`[data-field="${f}"]`)?.setAttribute('aria-invalid', 'true');
      }
      out.replaceChildren(
        el(
          doc,
          'p',
          { class: 'calc-error' },
          'Fix player points (whole numbers from 0 to 10,000) before adding a hole.'
        )
      );
      copyBtn.hidden = true;
      statusEl.textContent = '';
      summary = '';
      return;
    }

    const choiceKind =
      form.querySelector<HTMLInputElement>('input[name="wolf-choice"]:checked')?.value ?? 'partner';
    const choice: WolfChoice =
      choiceKind === 'lone'
        ? { type: 'lone' }
        : choiceKind === 'blind'
          ? { type: 'blind' }
          : { type: 'partner', partnerIndex: Number(partnerSelect.value) };
    const holeResult =
      (form.querySelector<HTMLInputElement>('input[name="wolf-result"]:checked')?.value as
        | WolfHoleResult
        | undefined) ?? 'wolf';

    const deltas = wolfHolePoints({
      playerCount,
      wolfIndex: activeWolf,
      choice,
      result: holeResult,
    });

    const overMaxFields: string[] = [];
    for (let i = 0; i < playerCount; i += 1) {
      if (parsedPoints[i] + deltas[i] > MAX_WOLF_POINTS) overMaxFields.push(`points-${i}`);
    }
    if (overMaxFields.length > 0) {
      resultRevision += 1;
      for (const f of overMaxFields) {
        form.querySelector(`[data-field="${f}"]`)?.setAttribute('aria-invalid', 'true');
      }
      out.replaceChildren(
        el(doc, 'p', { class: 'calc-error' }, 'Player points cannot exceed 10,000.')
      );
      copyBtn.hidden = true;
      statusEl.textContent = '';
      summary = '';
      return;
    }

    for (let i = 0; i < playerCount; i += 1) {
      points[i] = String(parsedPoints[i] + deltas[i]);
      const input = rowsWrap.querySelector<HTMLInputElement>(`[data-field="points-${i}"]`);
      if (input) input.value = points[i];
    }

    history.push({ deltas, prevWolf: activeWolf });
    activeWolf = (activeWolf + 1) % playerCount;
    undoHoleBtn.disabled = false;
    undoNote.textContent = `Hole added (${history.length} logged). Next Wolf: ${labelFor(activeWolf)}.`;
    syncSelectors();
    clearOutput();
  });

  undoHoleBtn.addEventListener('click', () => {
    const last = history.pop();
    if (!last) return;
    readRows();
    for (let i = 0; i < playerCount; i += 1) {
      const cur = parseNonNegInt(points[i]) ?? 0;
      points[i] = String(Math.max(0, cur - last.deltas[i]));
      const input = rowsWrap.querySelector<HTMLInputElement>(`[data-field="points-${i}"]`);
      if (input) input.value = points[i];
    }
    activeWolf = last.prevWolf % playerCount;
    undoHoleBtn.disabled = history.length === 0;
    undoNote.textContent =
      history.length > 0
        ? `Undid last hole (${history.length} logged). Wolf: ${labelFor(activeWolf)}.`
        : `Undid last hole. Wolf: ${labelFor(activeWolf)}.`;
    syncSelectors();
    clearOutput();
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    resultRevision += 1;
    readRows();
    for (const node of form.querySelectorAll('[aria-invalid="true"]')) {
      node.removeAttribute('aria-invalid');
    }

    const res = wolfResult({
      stake: stakeInput.value,
      players: Array.from({ length: playerCount }, (_, i) => ({
        name: names[i],
        points: points[i],
      })),
    });

    if (res.kind === 'invalid') {
      for (const f of res.fields) {
        form.querySelector(`[data-field="${f}"]`)?.setAttribute('aria-invalid', 'true');
      }
    }

    summary = renderResult(doc, out, copyBtn, statusEl, res, 'Each player’s Wolf net', true);
  });

  wireCopy(doc, copyBtn, statusEl, () => summary, () => resultRevision);

  drawRows();
  form.replaceChildren(
    el(doc, 'div', { class: 'side-top-row' }, countFieldset, stakeGroup),
    rowsHead,
    rowsWrap,
    holeHelperFs,
    el(doc, 'div', { class: 'calc-actions' }, submitBtn),
    out,
    el(doc, 'div', { class: 'calc-actions' }, copyBtn),
    statusEl
  );
  syncSelectors();
  form.hidden = false;
}

export function mountSideCalc(doc: Document = document): void {
  const form = doc.getElementById('side-calc') as HTMLFormElement | null;
  if (!form) return;
  const game = form.dataset.game;
  if (game === 'nassau') mountNassau(doc, form);
  else if (game === 'wolf') mountWolf(doc, form);
  else return;
  (doc.getElementById('side-calc-fallback') ?? form.parentElement?.querySelector('.side-calc-fallback'))?.remove();
}
