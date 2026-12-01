import { ASSET_VERSION, renderSiteNav, renderSharedFooter } from './render-pages.js';

const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

// Render only stable company metadata. Prices and source times still come from the API.
export function renderHome(source, companies) {
  const template = source.match(/<template id="companyTemplate">([\s\S]*?)<\/template>/);
  if (!template || !source.includes('<!-- COMPANY_CARDS -->')) throw new Error('Missing company template or insertion point');
  const cards = companies.map(company => {
    const deepLink = company.id === 'sk-hynix'
      ? '<a class="detail-deep-link" href="/sk-hynix-adr/" data-track-content="sk_hynix_adr" data-link-placement="home_company_detail">SK하이닉스 ADR 심화·계산기 →</a>'
      : `<a class="detail-deep-link" href="/adr-calculator/?company=${escapeHtml(company.id)}" data-track-content="adr_calculator" data-link-placement="home_company_detail">이 종목으로 계산기 열기 →</a>`;
    return template[1]
      .replace(/\{\{(id|name|krCode|usTicker|usExchange|ratioLabel|ratioSource|ratioSourceUrl|ratioVerifiedAt)\}\}/g, (_, field) => escapeHtml(company[field] ?? ''))
      .replace('<!-- DETAIL_DEEP_LINK -->', deepLink);
  }).join('');
  const coverageNames = companies.map(company => escapeHtml(company.name)).join(', ');
  return source
    .replace(template[0], '')
    .replace(
      /<!-- COMPANY_CARDS -->|<!-- SITE_NAV -->|<!-- SITE_FOOTER -->|<!-- COVERAGE_NAMES -->|<!-- ASSET_VERSION -->|\{\{companyCount\}\}/g,
      marker => {
        if (marker === '<!-- COMPANY_CARDS -->') return cards;
        if (marker === '<!-- SITE_NAV -->') return renderSiteNav('/');
        if (marker === '<!-- SITE_FOOTER -->') return renderSharedFooter('/');
        if (marker === '<!-- COVERAGE_NAMES -->') return coverageNames;
        if (marker === '<!-- ASSET_VERSION -->') return ASSET_VERSION;
        return String(companies.length);
      }
    );
}
