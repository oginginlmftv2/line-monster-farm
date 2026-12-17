'use strict';

// 解説の著者の行（モンスター詳細・アシストカード詳細で共通。build-spec 5-8）。
// 著者と解説の両方がそろっているときだけ出す。日付は YYYY-MM-DD だけを読み、空なら出さない。

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hasAuthoredExplanation(entry) {
  return Boolean(String(entry.author || '').trim() && String(entry.explanation || '').trim());
}

function formatJapaneseDate(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`;
}

function relativeAuthorUrl(authorUrl, rootPrefix) {
  const value = String(authorUrl || '').trim();
  if (!value) return '';
  if (/^https?:\/\//.test(value)) return value;
  return `${rootPrefix}${value.replace(/^\//, '')}`;
}

function contributorNames(entry) {
  return Array.isArray(entry.contributors)
    ? entry.contributors.map(name => String(name || '').trim()).filter(Boolean)
    : [];
}

function renderByline(entry, rootPrefix) {
  if (!hasAuthoredExplanation(entry)) return '';
  const authorUrl = relativeAuthorUrl(entry.authorUrl, rootPrefix);
  const author = authorUrl
    ? `<a href="${escapeHtml(authorUrl)}">${escapeHtml(String(entry.author).trim())}</a>`
    : escapeHtml(String(entry.author).trim());
  const contributors = contributorNames(entry);
  const createdAt = formatJapaneseDate(entry.createdAt);
  const updatedAt = formatJapaneseDate(entry.updatedAt);
  const contributorText = contributors.length
    ? `（加筆：${contributors.map(escapeHtml).join('・')}）`
    : '';
  const dateText = updatedAt
    ? ` ／ ${createdAt ? `${createdAt} 公開・` : ''}${updatedAt} 更新`
    : '';
  return `<p class="byline">著者：${author}${contributorText}${dateText}</p>`;
}

module.exports = { hasAuthoredExplanation, contributorNames, renderByline };
