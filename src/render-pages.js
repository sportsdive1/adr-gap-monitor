const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
})[character]);

export const ASSET_VERSION = '20261129-seo';

const NAV_ITEMS = [
  { href: '/sk-hynix-adr/', label: 'SK하이닉스 ADR', id: 'sk_hynix_adr' },
  { href: '/adr-calculator/', label: '계산기', id: 'adr_calculator' },
  { href: '/korean-adr-list/', label: 'ADR 종목', id: 'korean_adr_list' },
  { href: '/what-is-adr-gap/', label: '가이드', id: 'adr_guide' }
];

export function renderSiteNav(currentPath = '/') {
  const links = NAV_ITEMS.map(item => {
    const active = currentPath === item.href ? ' aria-current="page"' : '';
    return `<a class="nav-link" href="${item.href}"${active} data-track-content="${item.id}" data-link-placement="top_nav">${item.label}</a>`;
  }).join('');
  return `<div class="site-nav"><div class="nav-inner"><a class="brand" href="/" aria-label="ADR 괴리율 모니터 홈"><span>ADR<span class="brand-light">GAP</span></span></a><nav class="nav-links" aria-label="주요 메뉴">${links}</nav></div></div>`;
}

export function renderSharedFooter(currentPath = '/') {
  const navLinks = [
    { href: '/', label: '실시간 비교' },
    { href: '/sk-hynix-adr/', label: 'SK하이닉스 ADR' },
    { href: '/adr-calculator/', label: '괴리율 계산기' },
    { href: '/korean-adr-list/', label: '한국 ADR 종목' },
    { href: '/what-is-adr-gap/', label: '계산 가이드' },
    { href: '/terms.html', label: '이용약관' },
    { href: '/privacy.html', label: '개인정보처리방침' }
  ]
    .filter(item => item.href !== currentPath)
    .map(item => `<a href="${item.href}">${item.label}</a>`)
    .join('<span>·</span>');

  return `<footer class="footer">
      <p>본 서비스의 가격·환율은 참고용 지연 시세이며 실제 거래 가격과 다를 수 있습니다.</p>
      <p>ADR 비율, 기업행동, 환율, 거래 시간, 유동성 및 전환 비용에 따라 표시된 괴리율과 실제 전환·거래 결과는 달라질 수 있습니다.</p>
      <p>본 서비스는 정보 제공 목적이며 투자 권유 또는 매매 추천이 아닙니다. 투자 판단과 그 결과에 대한 책임은 이용자에게 있습니다.</p>
      <p>시세·환율 데이터: Yahoo Finance</p>
      <p class="footer-links">${navLinks}<span>·</span><a href="mailto:sportsdive1@gmail.com?subject=ADR%20%EA%B4%B4%EB%A6%AC%EC%9C%A8%20%EB%AA%A8%EB%8B%88%ED%84%B0%20%EB%AC%B8%EC%9D%98">문의·오류 제보</a></p>
    </footer>`;
}

function formatInverseRatio(commonPerAdr) {
  const inverse = 1 / commonPerAdr;
  if (Math.abs(inverse - Math.round(inverse)) < 1e-6) return `보통주 1주 = ADR ${Math.round(inverse)}주`;
  if (Math.abs(commonPerAdr - 5 / 9) < 1e-4) return '보통주 5주 = ADR 9주';
  if (Math.abs(commonPerAdr - Math.round(commonPerAdr)) < 1e-6) return `보통주 ${Math.round(commonPerAdr)}주 = ADR 1주`;
  return `보통주 1주 ≈ ADR ${inverse.toFixed(2)}주`;
}

export function renderAdrTableRows(companies) {
  return companies.map(company => {
    const id = escapeHtml(company.id);
    const name = escapeHtml(company.name);
    const krCode = escapeHtml(company.krCode);
    const usTicker = escapeHtml(company.usTicker);
    const usExchange = escapeHtml(company.usExchange);
    const ratioLabel = escapeHtml(company.ratioLabel);
    const inverseRatio = escapeHtml(formatInverseRatio(company.commonPerAdr));
    const ratioSource = escapeHtml(company.ratioSource);
    const ratioSourceUrl = escapeHtml(company.ratioSourceUrl);
    const ratioVerifiedAt = escapeHtml(company.ratioVerifiedAt);
    const detailLink = company.id === 'sk-hynix'
      ? `<a href="/sk-hynix-adr/" data-track-content="sk_hynix_adr" data-link-placement="adr_list_table">심화 비교</a>`
      : `<a href="/adr-calculator/?company=${id}" data-track-content="adr_calculator" data-link-placement="adr_list_table">계산기</a>`;

    return `<tr>
      <th scope="row"><strong>${name}</strong><span class="table-sub">KRX · ${krCode}</span></th>
      <td><strong>${usTicker}</strong><span class="table-sub">${usExchange}</span></td>
      <td><span>${ratioLabel}</span><span class="table-sub">${inverseRatio}</span></td>
      <td><a href="${ratioSourceUrl}" target="_blank" rel="noopener noreferrer">${ratioSource}</a><span class="table-sub">확인일: ${ratioVerifiedAt}</span></td>
      <td class="table-actions">${detailLink}</td>
    </tr>`;
  }).join('');
}

export function renderCalculatorOptions(companies) {
  const options = companies.map(company => {
    const id = escapeHtml(company.id);
    const label = `${escapeHtml(company.name)} (${escapeHtml(company.usTicker)} · ${escapeHtml(company.ratioLabel)})`;
    return `<option value="${id}">${label}</option>`;
  }).join('');
  return `${options}<option value="custom">직접 비율 입력</option>`;
}

export function renderDocumentPage(source, { currentPath, companies = [] }) {
  const skHynix = companies.find(company => company.id === 'sk-hynix');
  return source.replace(
    /<!-- SITE_NAV -->|<!-- SITE_FOOTER -->|<!-- ADR_TABLE_ROWS -->|<!-- CALCULATOR_OPTIONS -->|<!-- COMPANIES_JSON -->|<!-- SK_HYNIX_SOURCE -->|<!-- ASSET_VERSION -->/g,
    marker => {
      if (marker === '<!-- SITE_NAV -->') return renderSiteNav(currentPath);
      if (marker === '<!-- SITE_FOOTER -->') return renderSharedFooter(currentPath);
      if (marker === '<!-- ADR_TABLE_ROWS -->') return renderAdrTableRows(companies);
      if (marker === '<!-- CALCULATOR_OPTIONS -->') return renderCalculatorOptions(companies);
      if (marker === '<!-- COMPANIES_JSON -->') return JSON.stringify(companies).replace(/</g, '\\u003c');
      if (marker === '<!-- SK_HYNIX_SOURCE -->' && skHynix) {
        return `<a href="${escapeHtml(skHynix.ratioSourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(skHynix.ratioSource)}</a> (확인일: ${escapeHtml(skHynix.ratioVerifiedAt)})`;
      }
      if (marker === '<!-- ASSET_VERSION -->') return ASSET_VERSION;
      return '';
    }
  );
}
