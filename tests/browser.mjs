import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { marketFixture } from './fixtures.js';
import { compare, gapSummary, money, PREFERENCES_KEY } from '../assets/model.js';

const server = spawn(process.execPath, ['scripts/test-server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'] });
const url = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Test server startup timeout')), 15000);
  server.once('error', reject);
  server.once('exit', code => { clearTimeout(timer); reject(new Error(`Test server exited: ${code}`)); });
  server.stdout.on('data', chunk => {
    const match = String(chunk).match(/TEST_URL=(http:\/\/127\.0\.0\.1:\d+)/);
    if (match) { clearTimeout(timer); resolve(match[1]); }
  });
}).catch(error => { server.kill(); throw error; });
let browser;
const results = [];

try {
  await mkdir('test-results', { recursive: true });
  browser = await chromium.launch({ headless: true });
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    const label = viewport.width === 390 ? 'mobile' : 'desktop';
    const context = await browser.newContext({ viewport, locale: 'ko-KR', timezoneId: 'Asia/Seoul', deviceScaleFactor: 1, isMobile: label === 'mobile', hasTouch: label === 'mobile' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let mode = 'valid', offset = 0, heldResolve;
    let requests = [];
    await page.addInitScript(() => {
      const original = window.setInterval;
      window.__testIntervals = [];
      window.setInterval = (callback, delay, ...args) => {
        window.__testIntervals.push({ callback, delay });
        return original(callback, delay, ...args);
      };
    });
    await page.route('**/*', async route => {
      const target = new URL(route.request().url());
      if (target.origin !== url) { await route.abort(); return; }
      if (!target.pathname.startsWith('/api/')) { await route.continue(); return; }
      requests.push(target.pathname + target.search);
      const data = marketFixture(offset);
      if (mode === 'error') { await route.fulfill({ status: 502, json: { error: 'mock failure' } }); return; }
      if (mode === 'hold' && target.searchParams.get('company')) {
        await new Promise(resolve => { heldResolve = resolve; });
      }
      if (mode === 'invalid') { data.quotes['000660'].price = 0; data.quotes['105560'].price = 0; }
      if (mode === 'missingFx') data.fx = null;
      if (mode === 'invalidFx') data.fx.rates.KRW = 0;
      if (mode === 'invalidFxTime') data.fx.updatedAt = 'not-a-timestamp';
      if (mode === 'staleFx') { data.fx.stale = true; data.errors.fx = { message: 'mock FX failure' }; }
      if (mode === 'staleQuote') { data.quotes.KB.stale = true; data.errors.KB = { message: 'mock quote failure' }; }
      if (mode === 'partial') { delete data.quotes.WF; data.errors.WF = { message: 'mock quote failure' }; }
      if (mode === 'partialKr') { delete data.quotes['105560']; data.errors['105560'] = { message: 'mock quote failure' }; }
      if (target.pathname === '/api/companies') { await route.fulfill({ json: { companies: data.companies } }); return; }
      const requestedCompany = target.searchParams.get('company');
      if (requestedCompany) data.companies = data.companies.filter(c => c.id === requestedCompany);
      await route.fulfill({ json: data }).catch(error => {
        if (!/closed|canceled|aborted/i.test(error.message)) throw error;
      });
    });

    async function ready() {
      await page.waitForFunction(() => document.querySelectorAll('#companyList .stock-component').length === 9 && [...document.querySelectorAll('[data-role="kr-price"]')].every(element => element.textContent !== '—'));
      await page.locator('#refresh:not([disabled])').waitFor();
    }
    async function layout() {
      return page.evaluate(() => ({
        text: document.querySelector('main').innerText.replace(/마지막 새로고침:[^\n]*/, '마지막 새로고침'),
        overflow: document.documentElement.scrollWidth > innerWidth,
        boxes: [...document.querySelectorAll('header,.fx-card,.company-heading,.stock-prices,.coverage,.guide-help,footer')].filter(e => !e.hidden).map(e => {
          const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height];
        })
      }));
    }

    const priceRoles = ['summary-fair-adr', 'summary-adr', 'kr-price', 'us-price', 'kr-usd', 'us-krw'];
    const priceValues = card => card.evaluate((element, roles) => roles.map(role => element.querySelector(`[data-role="${role}"]`).textContent), priceRoles);
    async function assertFx(state = '') {
      if (state === 'missing') {
        assert.equal(await page.locator('#fxTime').innerText(), '환율: —');
        assert.equal(await page.locator('#fxUpdatedAt').innerText(), '환율을 불러오지 못했습니다.');
        return;
      }
      const fx = marketFixture(offset).fx;
      const rate = fx.rates.KRW.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      assert.equal(await page.locator('#fxTime').innerText(), `환율: 1 USD = ${rate}원`);
      // Match the browser context, independently of the host/CI machine's time zone.
      const sourceTime = new Date(fx.updatedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      assert.equal(await page.locator('#fxUpdatedAt').innerText(), `기준: ${sourceTime}${state ? ` · ${state}` : ''}`);
    }
    async function assertCleared(card) {
      assert.deepEqual(await priceValues(card), priceRoles.map(() => '—'), `${label}: ${mode} clears summary and detail prices`);
      assert.equal(await card.locator('[data-role="summary"]').innerText(), '비교 불가');
      for (const side of ['kr', 'us']) {
        assert.match(await card.locator(`[data-role="${side}-time"]`).textContent(), /불러오지 못했습니다/);
        assert.doesNotMatch(await card.locator(`[data-role="${side}-gap"]`).textContent(), /%|NaN|Infinity/);
      }
    }
    async function assertRestored() {
      await assertFx();
      const data = marketFixture(offset);
      for (const company of data.companies) {
        const card = page.locator(`[data-company-id="${company.id}"]`);
        const values = compare(data.quotes[company.krCode], data.quotes[company.usTicker], data.fx.rates.KRW, company.commonPerAdr);
        assert.deepEqual(await priceValues(card), [money(values.fairAdr, 'USD'), money(values.adr, 'USD'), money(values.krw, 'KRW'), money(values.adr, 'USD'), money(values.fairAdr, 'USD'), money(values.impliedKrw, 'KRW')]);
        assert.equal(await card.locator('[data-role="summary"]').innerText(), gapSummary(values.adrGap));
        assert.equal(await card.getAttribute('data-summary-state'), 'valid');
        assert.match(await card.locator('[data-role="kr-time"]').textContent(), /기준:.*정규장/);
        assert.match(await card.locator('[data-role="us-time"]').textContent(), /기준:.*시간외/);
        for (const side of ['kr', 'us']) assert.match(await card.locator(`[data-role="${side}-gap"]`).textContent(), /%/);
      }
    }

    requests = []; errors.length = 0; mode = 'hold';
    await page.goto(url + '/index.html?utm_source=local-test');
    assert.equal(page.url(), url + '/?utm_source=local-test');
    await page.waitForFunction(() => document.querySelectorAll('#companyList .stock-component').length === 9);
    assert.equal(await page.locator('#companyCount').innerText(), '9개 기업');
    assert.ok((await page.locator('[data-role="summary-adr"]').allTextContents()).every(value => value === '—'));
    await page.locator('#companyList > .stock-component').first().evaluate(card => { window.__initialCard = card; });
    const initialDeadline = Date.now() + 5000;
    while (!heldResolve && Date.now() < initialDeadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(heldResolve, 'Initial API request reached the controlled delay');
    mode = 'valid'; heldResolve(); heldResolve = undefined;
    await ready();
    assert.equal(await page.locator('#companyList > .stock-component').first().evaluate(card => card === window.__initialCard), true, 'Reuse server-rendered cards');
    const ids = await page.locator('[id]').evaluateAll(elements => elements.map(element => element.id));
    assert.equal(new Set(ids).size, ids.length, 'No duplicate IDs after initialization');
    assert.equal(await page.locator('.brand').innerText(), 'ADRGAP');
    assert.equal(await page.locator('.brand-mark, .brand svg, .brand img').count(), 0);
    const currentLayout = await layout();
    assert.equal(currentLayout.overflow, false, `${label}: horizontal overflow`);
    const cardLayout = await page.locator('#companyList > .stock-component').evaluateAll(cards => cards.map(card => {
      const box = card.getBoundingClientRect();
      const style = getComputedStyle(card);
      return { top: box.top, bottom: box.bottom, border: style.borderBottomWidth, radius: style.borderRadius };
    }));
    assert.equal(cardLayout.length, 9);
    assert.ok(cardLayout.every(card => card.border === '1px' && parseFloat(card.radius) > 0), `${label}: individually bordered cards`);
    assert.ok(cardLayout.slice(1).every((card, index) => Math.abs(card.top - cardLayout[index].bottom - 14) < 1), `${label}: 14px gaps between companies`);
    assert.deepEqual(requests, ['/api/market?company=sk-hynix', '/api/market']);
    for (const company of marketFixture().companies) {
      const data = marketFixture();
      const expected = compare(data.quotes[company.krCode], data.quotes[company.usTicker], data.fx.rates.KRW, company.commonPerAdr);
      const card = page.locator(`[data-company-id="${company.id}"]`);
      assert.equal(await card.locator('[data-role="monogram"]').innerText(), company.usTicker);
      assert.equal(await card.locator('[data-role="summary"]').innerText(), gapSummary(expected.adrGap));
      assert.equal(await card.locator('[data-role="summary-fair-adr"]').innerText(), money(expected.fairAdr, 'USD'));
      assert.equal(await card.locator('[data-role="summary-adr"]').innerText(), money(expected.adr, 'USD'));
      assert.match(await card.locator('[data-role="summary-kr-time"]').innerText(), /국내 기준:.*정규장/);
      assert.match(await card.locator('[data-role="summary-us-time"]').innerText(), /ADR 기준:.*시간외/);
      assert.equal(await card.locator('[data-role="pin"]').getAttribute('aria-pressed'), 'false');
    }

    // Currency view toggle (USD <-> KRW) updates summary values without extra API calls.
    const beforeCurrencyToggle = requests.length;
    await page.locator('.currency-btn[data-currency-view="KRW"]').click();
    assert.equal(requests.length, beforeCurrencyToggle);
    const skFixture = marketFixture();
    const skExpected = compare(skFixture.quotes['000660'], skFixture.quotes.SKHY, skFixture.fx.rates.KRW, 0.1);
    const skCard = page.locator('[data-company-id="sk-hynix"]');
    assert.equal(await skCard.locator('[data-role="summary-fair-adr"]').innerText(), money(skExpected.krw, 'KRW'));
    assert.equal(await skCard.locator('[data-role="summary-adr"]').innerText(), money(skExpected.impliedKrw, 'KRW'));
    assert.equal((await layout()).overflow, false, `${label}: KRW view overflow`);
    await page.locator('.currency-btn[data-currency-view="USD"]').click();
    assert.equal(await skCard.locator('[data-role="summary-fair-adr"]').innerText(), money(skExpected.fairAdr, 'USD'));
    assert.equal(await skCard.locator('[data-role="summary-adr"]').innerText(), money(skExpected.adr, 'USD'));

    assert.equal(await page.locator('#toggleMain').getAttribute('aria-expanded'), 'false');
    const controls = await page.locator('.company-actions button').evaluateAll(buttons => buttons.map(b => ({ height: b.getBoundingClientRect().height, name: b.getAttribute('aria-label') })));
    assert.ok(controls.every(b => b.height >= 44 && b.name));
    await page.screenshot({ path: `test-results/${label}.png`, fullPage: true });
    await page.screenshot({ path: `test-results/design-${label}-overview.png` });
    const first = page.locator('[data-company-id="kb-financial"]');
    await first.locator('[data-role="toggle"]').click();
    assert.equal(await first.locator('[data-role="content"]').isVisible(), true);
    assert.match(await first.locator('.detail-source').innerText(), /ADR 비율 출처:/);
    const event = await page.evaluate(() => window.dataLayer.filter(e => e.event === 'company_toggle').at(-1));
    assert.equal(event.company_id, 'kb-financial');
    assert.equal(event.toggle_action, 'open');
    assert.equal((await layout()).overflow, false);
    await page.screenshot({ path: `test-results/${label}-expanded.png`, fullPage: true });

    const initialKrTime = await page.locator('#krwTime').innerText();
    requests = []; offset = 60;
    await page.locator('#refresh').click(); await page.locator('#refresh:not([disabled])').waitFor();
    assert.deepEqual(requests, ['/api/market?force=1']);
    assert.notEqual(await page.locator('#krwTime').innerText(), initialKrTime);
    const unchanged = await page.locator('#krwTime').innerText();
    await page.locator('#refresh').click(); await page.locator('#refresh:not([disabled])').waitFor();
    assert.equal(await page.locator('#krwTime').innerText(), unchanged);

    const beforeNetworkError = await priceValues(first);
    const beforeNetworkTime = await first.locator('[data-role="kr-time"]').textContent();
    mode = 'error';
    await page.locator('#refresh').click(); await page.locator('#refresh:not([disabled])').waitFor();
    assert.equal(await page.locator('#status').isVisible(), true);
    assert.equal(await first.locator('[data-role="summary"]').innerText(), '갱신 실패 · 이전 표시');
    assert.deepEqual(await priceValues(first), beforeNetworkError, 'Network failures retain explicitly labeled previous prices');
    assert.equal(await first.locator('[data-role="kr-time"]').textContent(), beforeNetworkTime);
    await assertFx('갱신 실패 · 이전 환율');
    mode = 'valid';
    await page.locator('#refresh').click(); await page.locator('#refresh:not([disabled])').waitFor();
    assert.equal(await page.locator('#status').isVisible(), false);
    await assertFx();

    for (const invalidMode of ['invalid', 'missingFx', 'invalidFx', 'invalidFxTime', 'staleFx']) {
      const previousPrices = await priceValues(first);
      mode = invalidMode;
      const previousRefresh = '마지막 새로고침: 오후 03:30:00';
      await page.locator('#lastRefreshAt').evaluate((e, value) => { e.textContent = value; }, previousRefresh);
      await page.locator('#refresh').click(); await page.locator('#refresh:not([disabled])').waitFor();
      assert.equal(await page.locator('#lastRefreshAt').innerText(), previousRefresh);
      assert.equal(await page.locator('#status').isVisible(), true);
      assert.doesNotMatch(await page.locator('main').innerText(), /NaN|Infinity/);
      if (invalidMode === 'staleFx') {
        assert.equal(await first.locator('[data-role="summary"]').innerText(), '이전 시세 · 확인 필요');
        assert.deepEqual(await priceValues(first), previousPrices, 'Valid stale FX keeps comparison prices');
        await assertFx('최신 환율 오류 / 이전 환율');
      } else {
        const affected = invalidMode === 'invalid' ? ['sk-hynix', 'kb-financial'] : marketFixture().companies.map(company => company.id);
        for (const id of affected) await assertCleared(page.locator(`[data-company-id="${id}"]`));
        await assertFx(invalidMode === 'invalid' ? '' : 'missing');
      }
      assert.equal((await layout()).overflow, false, `${label}: FX error layout`);
      mode = 'valid'; offset++;
      await page.locator('#refresh').click(); await page.locator('#refresh:not([disabled])').waitFor();
      await assertRestored();
    }
    for (const partialMode of ['partial', 'partialKr']) {
      mode = partialMode; requests = [];
      const unaffected = page.locator('[data-company-id="sk-hynix"]');
      const previousPrices = await priceValues(unaffected);
      await page.locator('#refresh').click(); await page.locator('#refresh:not([disabled])').waitFor();
      assert.deepEqual(requests, ['/api/market?force=1']);
      const affected = page.locator(`[data-company-id="${partialMode === 'partial' ? 'woori-financial' : 'kb-financial'}"]`);
      await assertCleared(affected);
      assert.deepEqual(await priceValues(unaffected), previousPrices, 'Other companies keep their valid prices');
      assert.equal(await page.locator('#status').isVisible(), false);
      mode = 'valid'; offset++;
      await page.locator('#refresh').click(); await page.locator('#refresh:not([disabled])').waitFor();
      await assertRestored();
    }
    mode = 'staleQuote';
    const beforeStaleQuote = await priceValues(first);
    await page.locator('#refresh').click(); await page.locator('#refresh:not([disabled])').waitFor();
    assert.equal(await first.locator('[data-role="summary"]').innerText(), '이전 시세 · 확인 필요');
    assert.deepEqual(await priceValues(first), beforeStaleQuote, 'Valid stale quotes keep comparison prices');

    // An automatic request already in flight must not overwrite a newer manual refresh.
    mode = 'hold'; offset = 0; requests = [];
    await page.evaluate(() => { window.__testIntervals.find(i => i.delay === 3600000).callback(); });
    const holdDeadline = Date.now() + 5000;
    while (!heldResolve && Date.now() < holdDeadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(heldResolve, 'Automatic refresh did not start within the test deadline');
    mode = 'valid'; offset = 120;
    await page.evaluate(() => { document.querySelector('#refresh').onclick(); });
    await page.locator('#refresh:not([disabled])').waitFor();
    const latest = await page.locator('#krwTime').innerText();
    heldResolve();
    await page.waitForTimeout(50);
    assert.equal(await page.locator('#krwTime').innerText(), latest);
    assert.deepEqual(requests, ['/api/market?company=sk-hynix', '/api/market?force=1']);

    // Pinning only changes UI order and restores on this origin, without extra API calls.
    const requestCount = requests.length;
    await first.locator('[data-role="pin"]').click();
    assert.equal(await page.locator('#companyList > .stock-component').first().getAttribute('data-company-id'), 'kb-financial');
    assert.equal(await first.locator('[data-role="pin"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await first.locator('[data-role="pin"]').evaluate(e => e === document.activeElement), true);
    await page.locator('#toggleMain').click();
    assert.equal(await page.locator('[data-company-id="sk-hynix"] [data-role="content"]').isVisible(), true);
    await page.locator('#toggleMain').click();
    assert.equal(requests.length, requestCount);
    const saved = JSON.parse(await page.evaluate(key => localStorage.getItem(key), PREFERENCES_KEY));
    assert.deepEqual(saved.pinned, ['kb-financial']);
    assert.deepEqual(saved.expanded, { 'kb-financial': true, 'sk-hynix': false });
    requests = [];
    await page.reload(); await ready();
    assert.deepEqual(requests, ['/api/market?company=sk-hynix', '/api/market']);
    assert.equal(await page.locator('#companyList > .stock-component').first().getAttribute('data-company-id'), 'kb-financial');
    assert.equal(await first.locator('[data-role="content"]').isVisible(), true);
    assert.equal(await page.locator('#toggleMain').getAttribute('aria-expanded'), 'false');
    assert.equal((await layout()).overflow, false);
    await first.locator('[data-role="pin"]').focus();
    await page.keyboard.press('Space');
    assert.equal(await first.locator('[data-role="pin"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('#companyList > .stock-component').first().getAttribute('data-company-id'), 'sk-hynix');

    // Corrupt, unknown, and blocked storage handling.
    await page.evaluate(key => localStorage.setItem(key, '{broken'), PREFERENCES_KEY);
    await page.reload(); await ready();
    assert.equal(await page.locator('#toggleMain').getAttribute('aria-expanded'), 'false');
    assert.equal(await first.locator('[data-role="content"]').isVisible(), false);
    await page.evaluate(key => localStorage.setItem(key, JSON.stringify({ version: 1, pinned: ['unknown-company'], expanded: { 'unknown-company': true } })), PREFERENCES_KEY);
    await page.reload(); await ready();
    assert.equal(await page.locator('#companyList > .stock-component').first().getAttribute('data-company-id'), 'sk-hynix');
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } }));
    await page.reload(); await ready();
    await first.locator('[data-role="pin"]').click();
    await first.locator('[data-role="toggle"]').click();
    assert.equal(await first.locator('[data-role="content"]').isVisible(), true);
    assert.equal(await first.locator('[data-role="pin"]').getAttribute('aria-pressed'), 'true');
    requests = [];
    await page.locator('#refresh').click(); await page.locator('#refresh:not([disabled])').waitFor();
    assert.deepEqual(requests, ['/api/market?force=1']);

    // Initial API failure leaves stable company metadata, without implying previous prices exist.
    mode = 'error'; requests = [];
    await page.reload();
    await page.locator('#refresh:not([disabled])').waitFor();
    assert.equal(await page.locator('#companyList > .stock-component').count(), 9);
    assert.ok((await page.locator('[data-role="summary"]').allTextContents()).every(value => value === '비교 불가'));
    assert.ok((await page.locator('[data-role="summary-adr"]').allTextContents()).every(value => value === '—'));
    assert.deepEqual(requests, ['/api/market?company=sk-hynix']);
    for (const company of marketFixture().companies) await assertCleared(page.locator(`[data-company-id="${company.id}"]`));
    await assertFx('missing');
    mode = 'valid'; requests = [];
    await page.locator('#refresh').click(); await ready();
    assert.deepEqual(requests, ['/api/market?force=1']);
    assert.equal(await page.locator('#status').isVisible(), false);
    await assertFx();
    await first.locator('[data-role="toggle"]').click();

    await page.setViewportSize({ width: 320, height: 844 });
    assert.equal((await layout()).overflow, false, '320px overflow');
    await page.addStyleTag({ content: 'html{font-size:200%!important}' });
    assert.equal((await layout()).overflow, false, '200% text overflow');
    assert.equal(await first.locator('[data-role="toggle"]').isVisible(), true);

    // New SK Hynix page: single API call, live snapshot, and simulator.
    await page.setViewportSize(viewport);
    requests = []; offset = 0;
    await page.goto(url + '/sk-hynix-adr/');
    await page.locator('#refresh:not([disabled])').waitFor();
    assert.deepEqual(requests, ['/api/market?company=sk-hynix']);
    assert.equal(await page.locator('#skKrwPrice').innerText(), money(skExpected.krw, 'KRW'));
    assert.equal(await page.locator('#skAdrPrice').innerText(), money(skExpected.adr, 'USD'));
    await page.locator('#fillSample').click();
    assert.equal(await page.locator('#calcAdrGap').innerText(), '35.00% 높음');
    assert.equal(await page.locator('#calcImpliedKrw').innerText(), '270,000원');
    assert.equal((await layout()).overflow, false, `${label}: sk-hynix overflow`);
    await page.screenshot({ path: `test-results/sk-hynix-${label}.png`, fullPage: true });

    // New ADR Calculator page: zero initial API requests, manual + live-fetch calculation.
    requests = [];
    await page.goto(url + '/adr-calculator/?company=kt');
    assert.equal(await page.locator('#calcPreset').inputValue(), 'kt');
    assert.equal(await page.locator('#calcRatio').inputValue(), '0.5');
    assert.deepEqual(requests, []);
    await page.locator('#calcKr').fill('130000');
    await page.locator('#calcUs').fill('55');
    await page.locator('#calcFx').fill('1300');
    assert.equal(await page.locator('#calcAdrGap').innerText(), '10.00% 높음');
    assert.equal(await page.locator('#calcFairAdr').innerText(), '$50.00');
    assert.equal(await page.locator('#calcImpliedKrw').innerText(), '143,000원');
    await page.locator('#fillLive').click();
    await page.waitForFunction(() => document.getElementById('calcStatus').textContent.includes('참고용 지연 시세를 채웠습니다'));
    assert.deepEqual(requests, ['/api/market?company=kt']);
    assert.equal((await layout()).overflow, false, `${label}: calculator overflow`);
    await page.screenshot({ path: `test-results/calculator-${label}.png`, fullPage: true });

    // New Korean ADR list page: zero API calls, 9 rows, responsive table.
    requests = [];
    await page.goto(url + '/korean-adr-list/');
    assert.equal(await page.locator('.data-table tbody tr').count(), 9);
    assert.deepEqual(requests, []);
    assert.equal((await layout()).overflow, false, `${label}: adr-list overflow`);
    await page.screenshot({ path: `test-results/korean-adr-list-${label}.png`, fullPage: true });

    // All document/tool routes pass 320px + 200% text enlargement without overflow.
    await page.setViewportSize({ width: 320, height: 844 });
    for (const route of ['/sk-hynix-adr/', '/adr-calculator/', '/korean-adr-list/', '/what-is-adr-gap/', '/terms.html', '/privacy.html']) {
      const docResponse = await page.goto(url + route);
      assert.equal(docResponse.status(), 200);
      await page.addStyleTag({ content: 'html{font-size:200%!important}' });
      assert.equal(await page.locator('body.document-page').count(), 1);
      assert.equal(await page.locator('.brand').innerText(), 'ADRGAP');
      assert.equal(await page.locator('.brand-mark, .brand svg, .brand img').count(), 0);
      assert.equal(await page.locator('h1').count(), 1);
      assert.equal((await layout()).overflow, false, route + ' overflow at 200% text');
      if (route === '/what-is-adr-gap/') {
        await page.locator('.toc a[href="#calculation"]').click();
        assert.match(page.url(), /#calculation$/);
      }
    }
    assert.deepEqual(errors, []);
    results.push({ viewport: label, passed: true, initialApiRequests: 2, manualApiRequests: 1, routesVerified: 7 });
    await context.close();

    const noJs = await browser.newContext({ viewport, javaScriptEnabled: false, locale: 'ko-KR' });
    const noJsPage = await noJs.newPage();
    let noJsApiCalls = 0;
    await noJsPage.route('**/*', route => {
      const target = new URL(route.request().url());
      if (target.pathname.startsWith('/api/')) noJsApiCalls++;
      return target.origin !== url || target.pathname.startsWith('/api/') ? route.abort() : route.continue();
    });
    await noJsPage.goto(url);
    assert.equal(await noJsPage.locator('#companyList > .stock-component').count(), 9);
    for (const company of marketFixture().companies) {
      const card = noJsPage.locator(`[data-company-id="${company.id}"]`);
      assert.equal(await card.locator('[data-role="name"]').innerText(), company.name);
      assert.equal(await card.locator('[data-role="ratio"]').innerText(), company.ratioLabel);
      assert.equal(await card.locator('[data-role="us-ticker"]').innerText(), company.usTicker);
    }
    assert.equal(await noJsPage.locator('button:not([disabled])').count(), 0);
    assert.equal(await noJsPage.locator('.comparison noscript').isVisible(), true);
    assert.equal(await noJsPage.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.equal(noJsApiCalls, 0);
    await noJsPage.screenshot({ path: `test-results/seo-nojs-${label}.png` });
    results.push({ viewport: label, seoPassed: true, noJsApiCalls });
    await noJs.close();
  }
  console.log(JSON.stringify(results, null, 2));
  await writeFile('test-results/browser-results.json', JSON.stringify(results, null, 2));
} finally {
  await browser?.close();
  server.kill();
}
