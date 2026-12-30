(() => {
  'use strict';

  const articleSelector = 'article#note-article';
  const excluded = 'article, .note-body, blockquote, q, figure, aside, footer, nav, [data-related-notes]';
  const purchaseLabel = /^購入手続きへ(?:$|.*ポイント(?:還元|付与).*$)/u;
  const membershipLabel = /^(?:参加手続きへ|メンバーシップに参加(?:する)?|メンバーになる|プランに参加(?:する)?|加入手続きへ)$/u;
  const headingLabel = /^ここから先は[：:]?$/u;
  const routeFor = (pathname) => {
    const match = /^\/([^/]+)\/n\/([\w-]+)\/?$/u.exec(pathname);
    return match && { path: `/${match[1]}/n/${match[2]}`, key: match[2] };
  };
  const normalize = (text) => text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  const label = (element) => normalize(element.textContent);
  const isWithinContent = (element, article) => element.closest(excluded) === article;

  function isShown(element) {
    for (let node = element; node; node = node.parentElement) {
      if (node.hidden || node.getAttribute('aria-hidden') === 'true') return false;
      if (node.parentElement?.matches('details:not([open])') &&
          node !== node.parentElement.querySelector(':scope > summary')) return false;

      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
        return false;
      }
    }
    return true;
  }

  function actionsIn(region, article) {
    const actions = { purchases: [], memberships: [] };
    for (const action of region.querySelectorAll('button, a[href], [role="button"]')) {
      if (!isWithinContent(action, article)) continue;
      const name = normalize(action.getAttribute('aria-label') || action.textContent);
      if (purchaseLabel.test(name) && isShown(action)) actions.purchases.push(action);
      if (membershipLabel.test(name) && isShown(action)) actions.memberships.push(action);
    }
    return actions;
  }

  function singleArticlePrice(region, purchases, article) {
    if (!purchases.length) return null;

    const prices = new Set();
    for (const element of region.querySelectorAll('span, strong, b, div, p, dt, h3, h4')) {
      if (label(element) !== 'この記事のみ' || !isWithinContent(element, article) || !isShown(element)) {
        continue;
      }

      // Find the purchase button and price in the same offer as the label.
      for (let offer = element.parentElement; offer && region.contains(offer); offer = offer.parentElement) {
        const count = purchases.filter((purchase) => offer.contains(purchase)).length;
        if (count > 1) break;
        if (count === 0) continue;
        const text = normalize(offer.innerText ?? offer.textContent);
        const matches = [...text.matchAll(/¥\s*(\d{1,3}(?:,\d{3})+|\d+)(?![\d,])/gu)];
        if (matches.length !== 1) break;
        const amount = Number(matches[0][1].replaceAll(',', ''));
        if (Number.isSafeInteger(amount) && amount > 0) prices.add(amount);
        break;
      }
    }
    return prices.size === 1 ? `¥${prices.values().next().value.toLocaleString('ja-JP')}` : null;
  }

  function* restrictionHeadings(region, article) {
    for (const heading of region.querySelectorAll('h2, h3, h4, [role="heading"]')) {
      if (headingLabel.test(label(heading)) && isWithinContent(heading, article) && isShown(heading)) {
        yield heading;
      }
    }
  }

  function readRestriction(article) {
    for (const paywall of article.querySelectorAll('#note-paywall.note-paywall')) {
      if (!isWithinContent(paywall, article) || !isShown(paywall)) continue;
      const { purchases, memberships } = actionsIn(paywall, article);
      if (purchases.length || memberships.length) {
        const [heading] = restrictionHeadings(paywall, article);
        return {
          target: heading ?? paywall,
          membershipOnly: purchases.length === 0,
          price: singleArticlePrice(paywall, purchases, article)
        };
      }
    }

    for (const heading of restrictionHeadings(article, article)) {
      // Look for a nearby restriction panel without searching the entire article.
      let region = heading.parentElement;
      for (let depth = 0; depth < 5 && region !== article; depth++, region = region.parentElement) {
        const { purchases, memberships } = actionsIn(region, article);
        const followingPurchases = purchases.filter((action) =>
          heading.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING
        );
        const price = singleArticlePrice(region, followingPurchases, article);
        if (price) return { target: heading, membershipOnly: false, price };
        if (!purchases.length && memberships.some((action) =>
          heading.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING
        )) {
          return { target: heading, membershipOnly: true, price: null };
        }
      }
    }
    return null;
  }

  const styles = `
    :host {
      all: initial !important;
      display: block !important;
      position: fixed !important;
      z-index: 2147483647 !important;
      top: max(16px, env(safe-area-inset-top)) !important;
      right: max(16px, env(safe-area-inset-right)) !important;
      width: min(390px, calc(100% - 32px)) !important;
      color-scheme: light !important;
    }
    .card {
      position: relative;
      display: grid;
      grid-template-columns: 34px minmax(0, 1fr);
      gap: 12px;
      padding: 14px 43px 13px 14px;
      border: 1px solid #e5d4b9;
      border-radius: 14px;
      background: #fff;
      box-shadow: 0 8px 26px rgba(41, 31, 17, .13);
      color: #26221f;
      font: 14px/1.5 system-ui, -apple-system, BlinkMacSystemFont, "Hiragino Sans", Meiryo, sans-serif;
    }
    .badge {
      position: relative;
      width: 34px;
      height: 34px;
      border-radius: 10px;
      background: #fff1d7;
      color: #845410;
    }
    .badge::before, .badge::after {
      content: "";
      position: absolute;
      box-sizing: border-box;
      border: 2px solid currentColor;
    }
    .badge::before {
      width: 9px;
      height: 8px;
      top: 8px;
      left: 12.5px;
      border-bottom: 0;
      border-radius: 6px 6px 0 0;
    }
    .badge::after {
      width: 15px;
      height: 11px;
      top: 14px;
      left: 9.5px;
      border-radius: 3px;
    }
    p { margin: 0; }
    .title { font-size: 15px; font-weight: 750; }
    .price { margin-top: 2px; color: #554a3d; font-size: 13px; }
    button { cursor: pointer; font: inherit; }
    .jump {
      display: inline-block;
      min-height: 28px;
      margin-top: 4px;
      padding: 0;
      border: 0;
      background: transparent;
      color: #744709;
      text-align: left;
      text-decoration: underline;
      text-underline-offset: .2em;
      font-size: 13px;
      font-weight: 650;
    }
    .close {
      position: absolute;
      inset: 6px 6px auto auto;
      width: 34px;
      height: 34px;
      padding: 0;
      border: 0;
      border-radius: 8px;
      background: transparent;
      color: #554a3d;
      font-size: 23px;
      line-height: 1;
    }
    .close:hover { background: #f7f0e6; }
    button:focus-visible { outline: 2px solid #845410; outline-offset: 2px; }
    @media print { :host { display: none !important; } }
  `;

  let pathname;
  let route;
  let article;
  let dismissed = false;
  let restriction;
  let warning;
  let frame = null;
  const articleRoutes = new WeakMap();

  function showWarning(result) {
    if (!warning) {
      const host = document.createElement('div');
      const shadow = host.attachShadow({ mode: 'open' });
      if (typeof CSSStyleSheet.prototype.replaceSync === 'function') {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(styles);
        shadow.adoptedStyleSheets = [sheet];
      } else {
        const style = document.createElement('style');
        style.textContent = styles;
        shadow.append(style);
      }
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = `
        <span class="badge" aria-hidden="true"></span>
        <div>
          <div role="alert" aria-atomic="true">
            <p class="title"></p>
            <p class="price" hidden></p>
          </div>
          <button class="jump" type="button"></button>
        </div>
        <button class="close" type="button" aria-label="警告を閉じる">×</button>
      `;
      shadow.append(card);

      const jump = card.querySelector('.jump');
      jump.addEventListener('click', () => {
        if (routeFor(location.pathname)?.path !== route?.path || !restriction?.target.isConnected) return;
        restriction.target.scrollIntoView({
          block: 'center',
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
        });
      });
      card.querySelector('.close').addEventListener('click', () => {
        dismissed = true;
        removeWarning();
      });
      warning = { host, title: card.querySelector('.title'), price: card.querySelector('.price'), jump };
    }

    const title = result.membershipOnly ? 'この記事にはメンバー限定部分があります' : 'この記事には有料部分があります';
    const price = result.price ? `この記事のみ ${result.price}` : '';
    const jump = result.membershipOnly ? '限定部分の位置を確認' : '有料部分の位置を確認';
    if (warning.title.textContent !== title) warning.title.textContent = title;
    if (warning.price.textContent !== price) warning.price.textContent = price;
    warning.price.hidden = !price;
    if (warning.jump.textContent !== jump) warning.jump.textContent = jump;
    if (!warning.host.isConnected) document.documentElement.append(warning.host);
  }

  function removeWarning() {
    warning?.host.remove();
    warning = null;
  }

  function scan() {
    frame = null;
    pathname = location.pathname;
    const nextRoute = routeFor(pathname);
    if (nextRoute?.path !== route?.path) {
      removeWarning();
      dismissed = false;
    }
    route = nextRoute;

    article = null;
    if (route) {
      for (const candidate of document.querySelectorAll(articleSelector)) {
        const key = [...candidate.querySelectorAll('[data-note-key]')]
          .find((marker) => isWithinContent(marker, candidate))?.getAttribute('data-note-key');
        if (key ? key !== route.key : articleRoutes.has(candidate) && articleRoutes.get(candidate) !== route.path) {
          continue;
        }
        if (!isShown(candidate)) continue;
        article = candidate;
        articleRoutes.set(candidate, route.path);
        break;
      }
    }

    restriction = article && !dismissed ? readRestriction(article) : null;
    if (restriction) showWarning(restriction);
    else removeWarning();
  }

  function scheduleScan() {
    if (frame === null) frame = requestAnimationFrame(scan);
  }

  const observer = new MutationObserver((changes) => {
    if (pathname !== location.pathname) {
      scheduleScan();
      return;
    }
    if (!route || dismissed) return;

    for (const change of changes) {
      if (article && (!article.isConnected || article.contains(change.target) ||
          (change.type === 'attributes' && change.target.contains(article)))) {
        scheduleScan();
        return;
      }
      if (change.type === 'attributes' &&
          (change.target.matches(articleSelector) ||
           (!article && change.target.querySelector(articleSelector)))) {
        scheduleScan();
        return;
      }
      const element = change.target.nodeType === Node.ELEMENT_NODE ? change.target : change.target.parentElement;
      if (!article && element?.closest(articleSelector)) {
        scheduleScan();
        return;
      }
      if ([...change.addedNodes].some((node) => node.nodeType === Node.ELEMENT_NODE &&
          (node.matches(articleSelector) || node.querySelector(articleSelector)))) {
        scheduleScan();
        return;
      }
    }
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['id', 'class', 'style', 'hidden', 'aria-hidden', 'aria-label', 'role', 'href', 'open', 'data-note-key']
  });

  // The Navigation API sees same-document URL changes from the page's scripts.
  window.navigation?.addEventListener('currententrychange', scheduleScan);
  window.addEventListener('popstate', scheduleScan);
  window.addEventListener('pageshow', scheduleScan);
  scan();
})();
