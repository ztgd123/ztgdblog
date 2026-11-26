/* views/about.js · 关于：大头像卡 + 自我介绍 + SKILLS + CONTACT */
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import { avatarHtml } from '../components/siteIdentity.js';

let savedRail = null;

function overrideRail(html) {
  const rail = document.getElementById('railRight');
  if (!rail) return;
  savedRail = rail.innerHTML;
  rail.innerHTML = html;
}

function restoreRail() {
  const rail = document.getElementById('railRight');
  if (rail && savedRail !== null) rail.innerHTML = savedRail;
  savedRail = null;
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value) {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      return [];
    }
  }
  return [];
}

export default function createAbout() {
  let site = {};

  return {
    async render() {
      const config = await api.get('/api/site/config');
      site = config.site || {};
      const skills = asArray(site.skills).map((skill) => (
        `<span class="skill">${escapeHtml(skill)}</span>`
      )).join('');
      const contacts = asArray(site.contacts).map((item) => {
        const label = item.label || 'LINK';
        const url = item.url || '#';
        const text = item.text || url;
        return `<a href="${escapeHtml(url)}" ${/^https?:/i.test(url) ? 'target="_blank" rel="noopener noreferrer"' : ''}>`
          + `${escapeHtml(label)} · ${escapeHtml(text)}</a>`;
      }).join('');
      const introZh = site.introZh || '这里存放一些不成体系的记录：工作、读书、路上，以及偶尔的胡思乱想。';
      const introJp = site.introJp || '不思議と出逢い、夢を見る。紙と墨の小さな工房へようこそ。';
      const name = site.siteName || 'ZTGD';

      return '<section class="about-view">'
        + '<h2 class="page-title">ABOUT</h2>'
        + '<p class="page-sub">关于我，以及这个博客</p>'
        + '<div class="about-grid">'
        + '<div class="about-card">'
        + avatarHtml(site, 'about-avatar')
        + `<b>${escapeHtml(name)}</b>`
        + `<small class="en-label">${escapeHtml(site.siteNameSub || 'Atelier Keeper')}</small>`
        + '</div>'
        + '<div class="about-body">'
        + `<p>${escapeHtml(introZh)}</p>`
        + `<p>${escapeHtml(introJp)}</p>`
        + '<h3 class="section-title">SKILLS</h3>'
        + `<div class="skill-list">${skills || '<span class="skill">纸上炼金</span>'}</div>`
        + '<h3 class="section-title">CONTACT</h3>'
        + `<div class="contact-list">${contacts || '<span class="muted">暂未填写联系方式</span>'}</div>`
        + '</div></div>'
        + '</section>';
    },
    mount() {
      overrideRail(`<div class="rail-vertical">${escapeHtml(site.verticalSlogan || '不思議と出逢う、夢を見た。')}</div>`
        + `<div class="rail-badge">SINCE<br>${escapeHtml(site.since || '2021')}</div>`);
    },
    destroy() {
      restoreRail();
    }
  };
}
