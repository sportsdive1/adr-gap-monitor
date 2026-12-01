import companies from './companies.json';
import indexHtml from './index.html';
import termsHtml from './terms.html';
import privacyHtml from './privacy.html';
import adrGapGuideHtml from './what-is-adr-gap.html';
import skHynixAdrHtml from './sk-hynix-adr.html';
import adrCalculatorHtml from './adr-calculator.html';
import koreanAdrListHtml from './korean-adr-list.html';
import robotsTxt from './robots.txt';
import sitemapXml from './sitemap.xml';
import appJs from './assets/app.js';
import modelJs from './assets/model.js';
import calculatorJs from './assets/calculator.js';
import stylesCss from './assets/styles.css';
import faviconPng from './assets/favicon.png';
import faviconIco from './assets/favicon.ico';
import socialPreviewPng from './assets/social-preview.png';

import { createMarketService } from './src/market-service.js';
import { renderHome } from './src/render-home.js';
import { renderDocumentPage } from './src/render-pages.js';

const pages = new Map([
  ['/', renderHome(indexHtml, companies)],
  ['/what-is-adr-gap/', renderDocumentPage(adrGapGuideHtml, { currentPath: '/what-is-adr-gap/', companies })],
  ['/sk-hynix-adr/', renderDocumentPage(skHynixAdrHtml, { currentPath: '/sk-hynix-adr/', companies })],
  ['/adr-calculator/', renderDocumentPage(adrCalculatorHtml, { currentPath: '/adr-calculator/', companies })],
  ['/korean-adr-list/', renderDocumentPage(koreanAdrListHtml, { currentPath: '/korean-adr-list/', companies })],
  ['/terms.html', renderDocumentPage(termsHtml, { currentPath: '/terms.html', companies })],
  ['/privacy.html', renderDocumentPage(privacyHtml, { currentPath: '/privacy.html', companies })]
]);

const canonicalRedirects = new Map([
  ['/index.html', '/'],
  ['/what-is-adr-gap', '/what-is-adr-gap/'],
  ['/what-is-adr-gap.html', '/what-is-adr-gap/'],
  ['/sk-hynix-adr', '/sk-hynix-adr/'],
  ['/sk-hynix-adr.html', '/sk-hynix-adr/'],
  ['/adr-calculator', '/adr-calculator/'],
  ['/adr-calculator.html', '/adr-calculator/'],
  ['/korean-adr-list', '/korean-adr-list/'],
  ['/korean-adr-list.html', '/korean-adr-list/']
]);

const staticAssets = new Map([
  ['/assets/app.js', [appJs, 'application/javascript; charset=utf-8']],
  ['/assets/model.js', [modelJs, 'application/javascript; charset=utf-8']],
  ['/assets/calculator.js', [calculatorJs, 'application/javascript; charset=utf-8']],
  ['/assets/styles.css', [stylesCss, 'text/css; charset=utf-8']],
  ['/assets/favicon.png', [faviconPng, 'image/png']],
  ['/favicon.ico', [faviconIco, 'image/x-icon']],
  ['/assets/social-preview.png', [socialPreviewPng, 'image/png']],
  ['/robots.txt', [robotsTxt, 'text/plain; charset=utf-8']],
  ['/sitemap.xml', [sitemapXml, 'application/xml; charset=utf-8']]
]);

const { getQuote, getFx, getMarketData } = createMarketService(companies);
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const html = content => new Response(content, { headers: { 'content-type': 'text/html; charset=utf-8' } });
const asset = (content, contentType) => new Response(content, { headers: { 'content-type': contentType } });

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const canonical = new URL(url);
    if (['adrgap.com', 'www.adrgap.com'].includes(canonical.hostname)) {
      canonical.protocol = 'https:';
      canonical.hostname = 'adrgap.com';
      canonical.port = '';
    }
    const redirectedPath = canonicalRedirects.get(canonical.pathname);
    if (redirectedPath) canonical.pathname = redirectedPath;
    if (canonical.href !== url.href) return Response.redirect(canonical.href, 308);

    if (!url.pathname.startsWith('/api/')) {
      const staticEntry = staticAssets.get(url.pathname);
      if (staticEntry) return asset(staticEntry[0], staticEntry[1]);
      const pageContent = pages.get(url.pathname);
      if (pageContent) return html(pageContent);
      return new Response('Not found', { status: 404 });
    }

    if (url.pathname === '/api/companies') return json({ companies });
    if (url.pathname === '/api/quote') {
      const symbol = url.searchParams.get('symbol');
      const result = await getQuote(symbol, url.searchParams.get('force') === '1');
      return result.quote ? json(result.quote) : json({ error: result.error }, 502);
    }
    if (url.pathname === '/api/fx') {
      const result = await getFx(url.searchParams.get('force') === '1');
      return result.fx ? json(result.fx) : json({ error: result.error }, 502);
    }
    if (url.pathname === '/api/market') {
      const data = await getMarketData(url.searchParams.get('company'), url.searchParams.get('force') === '1');
      return data.error ? json({ error: data.error }, 404) : json(data);
    }
    return json({ error: 'Not found' }, 404);
  }
};
