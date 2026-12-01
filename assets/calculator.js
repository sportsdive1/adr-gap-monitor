import { compare, validFx, money, timeLabel, quoteTime, gapSummary } from './model.js';

const CALC_TIMESTAMP = '2026-01-01T00:00:00.000Z';
const MARKET_ERROR = '시세 또는 환율을 불러오지 못했습니다.';
const FX_ERROR = '환율을 불러오지 못했습니다.';

export function parsePositiveInput(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\s,원$]/g, '');
  if (!cleaned) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function calculateManual({ krPrice, usPrice, fx, ratio }) {
  const kr = parsePositiveInput(krPrice);
  const us = parsePositiveInput(usPrice);
  const rate = parsePositiveInput(fx);
  const commonPerAdr = parsePositiveInput(ratio);
  if (!kr || !us || !rate || !commonPerAdr) return null;
  return compare(
    { price: kr, timestamp: CALC_TIMESTAMP },
    { price: us, timestamp: CALC_TIMESTAMP },
    rate,
    commonPerAdr
  );
}

function track(window, event, parameters = {}) {
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ event, ...parameters });
}

function bindNavigationTracking(document, window) {
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-track-content]');
    if (!link) return;
    track(window, 'select_content', {
      content_type: 'navigation',
      item_id: link.dataset.trackContent,
      link_placement: link.dataset.linkPlacement || 'page_link'
    });
  });
}

async function fetchJson(fetchFn, url, signal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 12000);
  try {
    const response = await fetchFn(url, { signal: controller.signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `API 오류 ${response.status}`);
    return data;
  } catch (error) {
    if (error.name === 'AbortError' && !signal?.aborted) throw new Error('서버 응답 시간 초과');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function bindCalculatorForm({ document, window, companies, fixedCompanyId = null, fetchLive }) {
  const $ = id => document.getElementById(id);
  const preset = $('calcPreset');
  const krInput = $('calcKr');
  const usInput = $('calcUs');
  const fxInput = $('calcFx');
  const ratioInput = $('calcRatio');
  const ratioNote = $('calcRatioNote');
  const fillButton = $('fillLive');
  const sampleButton = $('fillSample');
  const clearButton = $('clearCalc');
  const calcStatus = $('calcStatus');
  if (!krInput || !usInput || !fxInput || !ratioInput) return;

  const byId = new Map(companies.map(company => [company.id, company]));
  let trackedInput = false;

  function selectedCompany() {
    if (fixedCompanyId) return byId.get(fixedCompanyId) || null;
    const id = preset?.value;
    return id && id !== 'custom' ? byId.get(id) || null : null;
  }

  function setStatus(message = '') {
    if (!calcStatus) return;
    calcStatus.textContent = message;
    calcStatus.hidden = !message;
  }

  function setResultValue(id, value) {
    const el = $(id);
    if (el) el.textContent = value;
  }

  function syncRatioFromPreset() {
    const company = selectedCompany();
    if (company) {
      ratioInput.value = String(company.commonPerAdr);
      ratioInput.readOnly = Boolean(fixedCompanyId);
      if (ratioNote) ratioNote.textContent = `${company.name} (${company.usTicker}) 기준 · ${company.ratioLabel}`;
    } else {
      ratioInput.readOnly = false;
      if (ratioNote) ratioNote.textContent = 'ADR 1주에 해당하는 국내 보통주 수를 입력하세요. (예: 10:1이면 0.1, 2:1이면 0.5)';
    }
  }

  function renderCalculation() {
    const anyFilled = [krInput.value, usInput.value, fxInput.value].some(value => value.trim() !== '');
    const result = calculateManual({
      krPrice: krInput.value,
      usPrice: usInput.value,
      fx: fxInput.value,
      ratio: ratioInput.value
    });
    if (!result) {
      setResultValue('calcAdrGap', anyFilled ? '입력값을 확인하세요' : '—');
      setResultValue('calcFairAdr', '—');
      setResultValue('calcUsdDiff', '—');
      setResultValue('calcImpliedKrw', '—');
      setResultValue('calcKoreaGap', '—');
      setResultValue('calcKrwDiff', '—');
      if (anyFilled) setStatus('국내 주가, 미국 ADR 가격, 환율, ADR 비율에 모두 0보다 큰 숫자를 입력하세요.');
      else setStatus('');
      return;
    }
    setStatus('');
    setResultValue('calcAdrGap', gapSummary(result.adrGap));
    setResultValue('calcFairAdr', money(result.fairAdr, 'USD'));
    setResultValue('calcUsdDiff', `${result.adrGap >= 0 ? '+' : '-'}${money(result.usdDifference, 'USD')}`);
    setResultValue('calcImpliedKrw', money(result.impliedKrw, 'KRW'));
    setResultValue('calcKoreaGap', gapSummary(result.koreaGap));
    setResultValue('calcKrwDiff', `${result.koreaGap >= 0 ? '+' : '-'}${money(result.krwDifference, 'KRW')}`);
  }

  if (preset && !fixedCompanyId) {
    const requested = new URLSearchParams(window.location.search).get('company');
    if (requested && byId.has(requested)) preset.value = requested;
    preset.addEventListener('change', () => {
      syncRatioFromPreset();
      renderCalculation();
      track(window, 'calculator_use', { item_id: preset.value, action: 'preset_change' });
    });
  }

  for (const input of [krInput, usInput, fxInput, ratioInput]) {
    input.addEventListener('input', () => {
      if (!fixedCompanyId && input === ratioInput && preset && preset.value !== 'custom') {
        const company = selectedCompany();
        if (company && Number(ratioInput.value) !== company.commonPerAdr) {
          preset.value = 'custom';
          if (ratioNote) ratioNote.textContent = '직접 입력한 ADR 비율로 계산합니다.';
        }
      }
      renderCalculation();
      if (!trackedInput) {
        trackedInput = true;
        track(window, 'calculator_use', { item_id: fixedCompanyId || preset?.value || 'custom', action: 'manual_input' });
      }
    });
  }

  if (fillButton && fetchLive) {
    fillButton.disabled = false;
    fillButton.addEventListener('click', async () => {
      const company = selectedCompany();
      if (!company) {
        setStatus('현재 시세 불러오기는 목록의 한국 ADR 기업을 선택했을 때 사용할 수 있습니다.');
        return;
      }
      fillButton.disabled = true;
      const originalText = fillButton.textContent;
      fillButton.textContent = '불러오는 중…';
      try {
        const data = await fetchLive(company.id);
        const kr = data?.quotes?.[company.krCode];
        const us = data?.quotes?.[company.usTicker];
        if (!kr || !us || !validFx(data?.fx)) throw new Error('유효한 시세 또는 환율을 가져오지 못했습니다.');
        krInput.value = String(Math.round(kr.price));
        usInput.value = Number(us.price).toFixed(2);
        fxInput.value = Number(data.fx.rates.KRW).toFixed(2);
        ratioInput.value = String(company.commonPerAdr);
        renderCalculation();
        setStatus(`참고용 지연 시세를 채웠습니다. (${company.name} · ${timeLabel(data.fx.updatedAt)} 환율 기준)`);
        track(window, 'calculator_use', { item_id: company.id, action: 'fill_live' });
      } catch (error) {
        setStatus(`시세를 불러오지 못했습니다. (${error.message})`);
      } finally {
        fillButton.textContent = originalText;
        fillButton.disabled = false;
      }
    });
  }

  if (sampleButton) {
    sampleButton.disabled = false;
    sampleButton.addEventListener('click', () => {
      const company = selectedCompany();
      if (company?.id === 'sk-hynix' || fixedCompanyId === 'sk-hynix') {
        krInput.value = '200000';
        usInput.value = '20.00';
        fxInput.value = '1350.00';
        ratioInput.value = '0.1';
      } else {
        krInput.value = '130000';
        usInput.value = '55.00';
        fxInput.value = '1300.00';
        ratioInput.value = String(company?.commonPerAdr ?? 0.5);
      }
      renderCalculation();
      setStatus('실제 시세가 아닌 가상 예시 값을 채웠습니다.');
      track(window, 'calculator_use', { item_id: fixedCompanyId || preset?.value || 'custom', action: 'fill_sample' });
    });
  }

  if (clearButton) {
    clearButton.disabled = false;
    clearButton.addEventListener('click', () => {
      krInput.value = '';
      usInput.value = '';
      fxInput.value = '';
      syncRatioFromPreset();
      renderCalculation();
    });
  }

  syncRatioFromPreset();
  renderCalculation();
}

export function initSkHynixPage({ document, window, companies, fetchFn = window.fetch.bind(window), now = () => new Date() }) {
  const $ = id => document.getElementById(id);
  const company = companies.find(item => item.id === 'sk-hynix');
  if (!company) return null;

  let active = null;
  let generation = 0;
  let latestMarket = null;
  let displayedFx = null;

  function setStatus(message = '') {
    const el = $('status');
    if (!el) return;
    el.textContent = message;
    el.hidden = !message;
  }

  function renderFx(fx, notice = '') {
    displayedFx = validFx(fx) ? fx : null;
    if (!displayedFx) {
      $('fxTime').textContent = '환율: —';
      $('fxUpdatedAt').textContent = FX_ERROR;
      return;
    }
    $('fxTime').textContent = `환율: 1 USD = ${fx.rates.KRW.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}원`;
    const state = notice || (fx.stale ? '최신 환율 오류 / 이전 환율' : '');
    $('fxUpdatedAt').textContent = `기준: ${timeLabel(fx.updatedAt)}${state ? ` · ${state}` : ''}`;
  }

  function clearValues(message) {
    for (const id of ['skSummaryGap', 'skKrwPrice', 'skImpliedKrw', 'skFairAdr', 'skAdrPrice', 'skKrwGapCopy', 'skAdrGapCopy']) {
      const el = $(id);
      if (el) el.textContent = id === 'skSummaryGap' ? '비교 불가' : '—';
    }
    $('skKrTime').textContent = message;
    $('skUsTime').textContent = message;
  }

  function renderMarket(market) {
    renderFx(market.fx);
    const kr = market.quotes?.[company.krCode];
    const us = market.quotes?.[company.usTicker];
    const values = validFx(market.fx) && compare(kr, us, market.fx.rates.KRW, company.commonPerAdr);
    if (!values) {
      clearValues(validFx(market.fx) ? MARKET_ERROR : FX_ERROR);
      setStatus(MARKET_ERROR);
      return false;
    }
    latestMarket = market;
    const healthy = !kr.stale && !us.stale && !market.fx.stale;
    $('skSummaryGap').textContent = healthy ? gapSummary(values.adrGap) : '이전 시세 · 확인 필요';
    $('skKrwPrice').textContent = money(values.krw, 'KRW');
    $('skImpliedKrw').textContent = money(values.impliedKrw, 'KRW');
    $('skFairAdr').textContent = money(values.fairAdr, 'USD');
    $('skAdrPrice').textContent = money(values.adr, 'USD');
    $('skKrTime').textContent = quoteTime(kr);
    $('skUsTime').textContent = quoteTime(us);
    $('skKrwGapCopy').textContent = `국내 주가는 ADR 원화 환산가보다 ${Math.abs(values.koreaGap).toFixed(2)}% (${money(values.krwDifference, 'KRW')}) ${values.koreaGap >= 0 ? '높은' : '낮은'} 상태입니다.`;
    $('skAdrGapCopy').textContent = `미국 SKHY는 국내 달러 환산가보다 ${Math.abs(values.adrGap).toFixed(2)}% (${money(values.usdDifference, 'USD')}) ${values.adrGap >= 0 ? '높은' : '낮은'} 상태입니다.`;
    setStatus(healthy ? '' : MARKET_ERROR);
    return healthy;
  }

  function refresh(force = false) {
    if (active && (!force || active.force)) return active.promise;
    active?.controller.abort();
    const token = ++generation;
    const controller = new AbortController();
    const task = { force, controller };
    active = task;
    $('refresh').disabled = true;
    $('refreshLabel').textContent = '업데이트 중…';
    task.promise = (async () => {
      try {
        const market = await fetchJson(fetchFn, force ? '/api/market?company=sk-hynix&force=1' : '/api/market?company=sk-hynix', controller.signal);
        if (token !== generation) return;
        if (renderMarket(market)) {
          $('lastRefreshAt').textContent = `마지막 새로고침: ${now().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
        }
      } catch (error) {
        if (!controller.signal.aborted && token === generation) {
          renderFx(displayedFx, '갱신 실패 · 이전 환율');
          if ($('skAdrPrice').textContent !== '—') $('skSummaryGap').textContent = '갱신 실패 · 이전 표시';
          else clearValues(MARKET_ERROR);
          setStatus(`시세를 불러오지 못했습니다. (${error.message})`);
        }
      } finally {
        if (active === task) {
          active = null;
          $('refresh').disabled = false;
          $('refreshLabel').textContent = '새로고침';
        }
      }
    })();
    return task.promise;
  }

  $('refresh').onclick = () => {
    track(window, 'manual_refresh', { item_id: 'sk-hynix' });
    return refresh(true);
  };

  bindCalculatorForm({
    document,
    window,
    companies,
    fixedCompanyId: 'sk-hynix',
    fetchLive: async () => latestMarket || fetchJson(fetchFn, '/api/market?company=sk-hynix')
  });

  return { refresh };
}

export function initTools({ document, window, fetchFn = window.fetch.bind(window), now = () => new Date() }) {
  bindNavigationTracking(document, window);
  const pageType = document.body?.dataset?.page;
  const dataEl = document.getElementById('companiesData');
  let companies = [];
  if (dataEl?.textContent) {
    try { companies = JSON.parse(dataEl.textContent); } catch { companies = []; }
  }
  if (pageType === 'sk-hynix') {
    const controller = initSkHynixPage({ document, window, companies, fetchFn, now });
    controller?.refresh(false);
    return controller;
  }
  if (pageType === 'calculator') {
    bindCalculatorForm({
      document,
      window,
      companies,
      fetchLive: companyId => fetchJson(fetchFn, `/api/market?company=${encodeURIComponent(companyId)}`)
    });
  }
  return null;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  initTools({ window, document });
}
