const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { once } = require('node:events');
const { join } = require('node:path');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

const script = readFileSync(join(__dirname, '../content.js'), 'utf8');
const first = '/writer/n/n123abc';
const second = '/writer/n/n456def';
const offer = `
  <section>
    <div><strong>この記事のみ</strong><span><span>￥</span><b>550</b></span></div>
    <button><span>購入手続きへ</span><span>5％ポイント還元</span></button>
  </section>
`;
const panel = `<section><div><h2>ここから先は</h2><span>1,000字</span></div>${offer}</section>`;
const paywall = (body) => `<div id="note-paywall" class="note-paywall">${body}</div>`;
const article = (body, key = 'n123abc') =>
  `<article id="note-article"><div data-note-key="${key}"><div class="note-body">記事の本文</div></div>${body}</article>`;

function setup(t, body, path = first, reducedMotion = false) {
  const { window } = new JSDOM(body, { url: `https://note.com${path}`, runScripts: 'outside-only' });
  const { document } = window;
  const observers = [];
  const NativeMutationObserver = window.MutationObserver;
  window.MutationObserver = class extends NativeMutationObserver {
    constructor(callback) {
      super(callback);
      observers.push(this);
    }
  };
  t.after(() => {
    for (const observer of observers) observer.disconnect();
    window.close();
  });
  const frames = [];
  const scrolls = [];
  window.navigation = new window.EventTarget();
  window.matchMedia = () => ({ matches: reducedMotion });
  window.requestAnimationFrame = (callback) => frames.push(callback);
  window.HTMLElement.prototype.scrollIntoView = function (options) {
    scrolls.push([this, options.block, options.behavior]);
  };
  window.eval(script);

  return {
    document,
    scrolls,
    async flush() {
      await Promise.resolve();
      frames.splice(0).forEach((callback) => callback());
    },
    warning() {
      return Array.from(document.documentElement.children).find((node) => node.shadowRoot)?.shadowRoot;
    },
    push(pathname) {
      window.history.pushState({}, '', pathname);
      window.navigation.dispatchEvent(new window.Event('currententrychange'));
    },
    async travel(direction) {
      const popped = once(window, 'popstate');
      window.history[direction]();
      await popped;
    }
  };
}

test('無料記事と構造化データだけが有料と示す記事に警告しない', (t) => {
  const metadata = '<script type="application/ld+json">{"isAccessibleForFree":false}</script>';
  const page = setup(t, metadata + article('<p>ログイン済みの全文</p>'));
  assert.equal(page.warning(), undefined);
});

test('購入制限を表示し、「この記事のみ」の価格だけを案内する', (t) => {
  const bundle = '<section><p>セット販売 ¥2,000</p><button>購入手続きへ</button></section>';
  const page = setup(t, article(paywall(panel + bundle)));
  const warning = page.warning();
  assert.equal(warning.querySelector('.title').textContent, 'この記事には有料部分があります');
  assert.equal(warning.querySelector('.price').textContent, 'この記事のみ ¥550');
  assert.equal(warning.querySelector('.price').hidden, false);
  assert.equal(warning.querySelector('.close').getAttribute('aria-label'), '警告を閉じる');
  assert.equal(page.scrolls.length, 0);
});

test('標準の購入欄では「ここから先は」の見出しを画面中央に表示する', (t) => {
  const hiddenHeading = '<h2 hidden>ここから先は</h2>';
  const page = setup(t, article(paywall(hiddenHeading + panel)));
  page.warning().querySelector('.jump').click();
  assert.deepEqual(page.scrolls, [[page.document.querySelector('h2:not([hidden])'), 'center', 'smooth']]);
});

test('標準の購入欄に見出しがない場合は購入欄を画面中央に表示する', (t) => {
  const page = setup(t, article(paywall(offer)));
  page.warning().querySelector('.jump').click();
  assert.deepEqual(page.scrolls, [[page.document.querySelector('#note-paywall'), 'center', 'smooth']]);
});

test('制限欄の目印がなくても見出しと購入ボタンから検出してスクロールする', (t) => {
  const page = setup(t, article(panel), `${first}/?from=top#share`, true);
  let purchases = 0;
  page.document.querySelector('article button').addEventListener('click', () => purchases++);
  page.warning().querySelector('.jump').click();
  assert.deepEqual(page.scrolls, [[page.document.querySelector('h2'), 'center', 'instant']]);
  assert.equal(purchases, 0);
});

test('メンバー限定の案内は単品価格を表示しない', (t) => {
  const page = setup(t, article(paywall('<p>月額 ¥1,200</p><button>参加手続きへ</button>')));
  assert.equal(page.warning().querySelector('.title').textContent, 'この記事にはメンバー限定部分があります');
  assert.equal(page.warning().querySelector('.price').hidden, true);
  assert.equal(page.warning().querySelector('.jump').textContent, '限定部分の位置を確認');
});

test('記事の外、フッター、本文、引用、ボタンに似たテキストを無視する', (t) => {
  const chip = '<section><h2>ここから先は</h2><p>この記事のみ ¥550</p><span>購入手続きへ</span></section>';
  const body = `<footer>${paywall(panel)}</footer><div class="note-body">${panel}</div>
    <blockquote>${panel}</blockquote><aside>${panel}</aside>${chip}
    <section style="display:none">${panel}</section>`;
  const page = setup(t, article(body) + panel);
  assert.equal(page.warning(), undefined);
});

test('ローディングからの遅延描画と制限解除を検出する', async (t) => {
  const page = setup(t, article(paywall('<template></template><p>読み込み中</p>')));
  assert.equal(page.warning(), undefined);
  const region = page.document.querySelector('#note-paywall');
  region.innerHTML = panel;
  await page.flush();
  assert.ok(page.warning());
  region.hidden = true;
  await page.flush();
  assert.equal(page.warning(), undefined);
  region.hidden = false;
  await page.flush();
  assert.ok(page.warning());
  region.replaceWith(page.document.createElement('p'));
  await page.flush();
  assert.equal(page.warning(), undefined);
});

test('閉じた警告は同じ記事の再描画やクエリ変更で再表示しない', async (t) => {
  const page = setup(t, article(paywall(panel)));
  page.warning().querySelector('.close').click();
  page.document.querySelector('#note-article').outerHTML = article(paywall(panel));
  page.push(`${first}/?ref=other#details`);
  await page.flush();
  assert.equal(page.warning(), undefined);
  page.push(second);
  page.document.querySelector('[data-note-key]').dataset.noteKey = 'n456def';
  await page.flush();
  assert.ok(page.warning());
});

test('一覧から記事への遷移、古い記事キー、履歴操作に対応する', async (t) => {
  const page = setup(t, article(paywall(panel)), '/');
  assert.equal(page.warning(), undefined);
  page.push(first);
  await page.flush();
  assert.ok(page.warning());
  page.push(second);
  await page.flush();
  assert.equal(page.warning(), undefined);

  const marker = page.document.querySelector('[data-note-key]');
  marker.dataset.noteKey = 'n456def';
  await page.flush();
  assert.ok(page.warning());

  await page.travel('back');
  await page.flush();
  assert.equal(page.warning(), undefined);
  marker.dataset.noteKey = 'n123abc';
  await page.flush();
  assert.ok(page.warning());
  await page.travel('back');
  await page.flush();
  assert.equal(page.warning(), undefined);
  await page.travel('forward');
  await page.flush();
  assert.ok(page.warning());
});
