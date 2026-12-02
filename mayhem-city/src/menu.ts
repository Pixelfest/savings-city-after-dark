import { SCENARIOS } from './scenarios';

/** The scenario picker (scenarios.html): every scenario in the list, with links into the game. */
const list = document.querySelector('#scenarios')!;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
}

function link(text: string, href: string, className = ''): HTMLAnchorElement {
  const a = element('a', text);
  a.href = href;
  a.className = className;
  return a;
}

for (const s of SCENARIOS) {
  const item = element('li');
  item.dataset.scenario = s.id;
  item.append(
    element('h2', s.title),
    element('p', s.description),
    link('Open', `./?scenario=${s.id}`),
    link('First person', `./?scenario=${s.id}&view=fps`, 'secondary'),
  );
  list.append(item);
}
