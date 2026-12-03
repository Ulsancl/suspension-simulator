import { settledEstimate } from './experiments.js';

const WIDTH = 720;
const lanes = [
  { key: 'travel', color: '#71dad0' },
  { key: 'contactForce', color: '#ffc076' },
  { key: 'acceleration', color: '#a8baff' },
];

export function sampleAt(history, live, time) {
  if (time >= live.time) return live;
  let low = 0, high = history.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (history[middle].time < time) low = middle + 1;
    else high = middle;
  }
  const right = history[low].time < time ? live : history[low];
  const left = history[Math.max(0, low - Number(right !== live))];
  return Math.abs(time - left.time) <= Math.abs(right.time - time) ? left : right;
}

function transition(state) {
  if (state.bottomed) return '압축 한계 초과';
  if (state.toppedOut) return '신장 한계 초과';
  return state.contact ? '접지 중' : '접지 이탈';
}

const seconds = time => `${time.toFixed(3)} s`;
const signed = (value, digits) => `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(digits)}`;

export function createTimeline(seek) {
  const root = document.getElementById('session-timeline');
  const slider = root.querySelector('input');
  const plot = root.querySelector('svg');
  const timeLabel = root.querySelector('#timeline-time');
  const stateLabel = root.querySelector('#timeline-state');
  const delta = root.querySelector('#timeline-delta');
  const events = root.querySelector('#timeline-events');
  const nowButton = root.querySelector('#timeline-now');
  let history, live, lastDraw = -Infinity, displayedData;
  let viewEnd = 0, viewStart = 0;

  slider.addEventListener('input', () => seek(history[Number(slider.value)]?.time ?? live.time));
  nowButton.addEventListener('click', () => seek(null));
  events.addEventListener('click', event => {
    const button = event.target.closest('button[data-time]');
    if (button) seek(Number(button.dataset.time));
  });

  function draw(rows, config, accel) {
    viewStart = rows[0].time;
    viewEnd = rows.at(-1).time;
    const x = time => WIDTH * (time - viewStart) / Math.max(viewEnd - viewStart, 1e-9);
    const columns = lanes.map(({ key, color }, lane) => {
      const read = key === 'acceleration' ? accel : row => row[key];
      let min = Infinity, max = -Infinity;
      for (const row of rows) { min = Math.min(min, read(row)); max = Math.max(max, read(row)); }
      const top = lane * 20;
      const y = value => top + (max - min < 1e-9 ? 10 : 17 - 14 * (value - min) / (max - min));
      const buckets = new Map();
      for (const row of rows) {
        const pixel = Math.round(x(row.time) / 2), value = read(row);
        const bucket = buckets.get(pixel);
        if (!bucket) buckets.set(pixel, [value, value]);
        else { bucket[0] = Math.min(bucket[0], value); bucket[1] = Math.max(bucket[1], value); }
      }
      const curve = [...buckets].map(([pixel, [lo, hi]]) => `${2 * pixel},${y((lo + hi) / 2).toFixed(2)}`).join(' ');
      const peaks = [...buckets].filter(([, [lo, hi]]) => lo !== hi)
        .map(([pixel, [lo, hi]]) => `M${2 * pixel},${y(lo).toFixed(2)}V${y(hi).toFixed(2)}`).join('');
      return `<path d="M0 ${top + 19.5}H${WIDTH}" stroke="#334a5a" stroke-width="1"/><polyline points="${curve}" fill="none" stroke="${color}" vector-effect="non-scaling-stroke"/><path d="${peaks}" fill="none" stroke="${color}" opacity=".55"/>`;
    });
    plot.innerHTML = `${columns.join('')}<line data-timeline-marker y1="0" y2="60" stroke="#f0f8ff" stroke-width="2" vector-effect="non-scaling-stroke"/>`;

    const peak = rows.reduce((a, b) => Math.abs(b.travel) > Math.abs(a.travel) ? b : a);
    const marks = Math.abs(peak.travel) >= .0001 ? [['최대 이동량', peak.time]] : [];
    for (const [key, title] of [['contact', '접지'], ['bottomed', '압축 한계'], ['toppedOut', '신장 한계']]) {
      const found = new Set();
      for (let index = rows.length - 1; index > 0 && found.size < 2; index--) {
        if (rows[index][key] === rows[index - 1][key]) continue;
        const entered = rows[index][key];
        if (found.has(entered)) continue;
        found.add(entered);
        marks.push([`${title} ${key === 'contact' ? (entered ? '회복' : '이탈') : (entered ? '진입' : '복귀')}`, rows[index].time]);
      }
    }
    const settled = settledEstimate(config, viewEnd, rows);
    if (settled.status === 'settled' && viewStart <= settled.eventEndTime) {
      marks.push(['정착 추정', settled.eventEndTime + settled.estimatedSeconds]);
    }
    events.replaceChildren(...marks.sort((a, b) => a[1] - b[1]).map(([label, time]) => {
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.time = String(time);
      button.textContent = `${label} · ${seconds(time)}`;
      return button;
    }));
    events.hidden = marks.length === 0;
  }

  return { update(rows, latest, state, config, reviewing, playing) {
    const reset = rows !== history;
    history = rows;
    live = latest;
    const hasEndpoint = rows.at(-1).time !== latest.time;
    const finalIndex = rows.length - 1 + Number(hasEndpoint);
    const accel = row => config.holderMode === 'fixed' ? row.wheelAcceleration : row.bodyAcceleration;
    const now = performance.now();
    if (reset || displayedData !== latest.time && (!playing || now - lastDraw >= 140)) {
      draw(hasEndpoint ? [...rows, latest] : rows, config, accel);
      displayedData = latest.time;
      lastDraw = now;
    }
    const ratio = Math.min(1, Math.max(0, (state.time - viewStart) / Math.max(viewEnd - viewStart, 1e-9)));
    const marker = plot.querySelector('[data-timeline-marker]');
    marker.setAttribute('x1', ratio * (WIDTH - 1));
    marker.setAttribute('x2', ratio * (WIDTH - 1));
    if (Number(slider.max) !== finalIndex) slider.max = finalIndex;
    slider.disabled = finalIndex === 0;
    slider.value = state.time === latest.time ? finalIndex : rows.indexOf(state);
    slider.setAttribute('aria-valuetext', `${seconds(state.time)} / ${seconds(latest.time)}`);
    timeLabel.textContent = `${seconds(state.time)} / ${seconds(latest.time)}`;
    stateLabel.textContent = `${reviewing ? '기록' : '현재'} · ${transition(state)}`;
    root.dataset.mode = reviewing ? 'review' : 'live';
    nowButton.disabled = !reviewing;
    const baseline = rows[0];
    delta.textContent = `${seconds(baseline.time)} 대비  이동량 ${signed((state.travel - baseline.travel) * 1000, 1)} mm  ·  접지력 ${signed((state.contactForce - baseline.contactForce) / 1000, 2)} kN  ·  가속도 ${signed(accel(state) - accel(baseline), 2)} m/s²`;
  } };
}
