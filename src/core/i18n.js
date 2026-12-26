/** 介面文字：各工具用 addText() 登記自己的字典；內部一律用 t(key) 取字。 */
const dict = { zh: {}, en: {} };
let lang = 'zh';

export const getLang = () => lang;

export function setLang(next) {
  lang = next === 'en' ? 'en' : 'zh';
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-Hant';
}

export function addText({ zh = {}, en = {} }) {
  Object.assign(dict.zh, zh);
  Object.assign(dict.en, en);
}

export const hasText = (key) => key in dict[lang] || key in dict.zh;

/** 取字並代入 {name}；缺英文退回中文，都沒有就回傳 key 本身，方便看出漏字。 */
export function t(key, vars) {
  return fill(dict[lang][key] ?? dict.zh[key] ?? key, vars);
}

export function fill(text, vars) {
  return vars ? text.replace(/\{(\w+)\}/g, (_, name) => (vars[name] !== undefined ? vars[name] : '')) : text;
}

/** tools.json 裡的 { zh, en } 欄位。 */
export const pick = (field) => (field ? field[lang] ?? field.zh : '');
