'use strict';






function normName(value) {
  return String(value === null || value === undefined ? '' : value)
    .trim()
    .toLocaleLowerCase();
}

function normEmail(value) {
  return String(value === null || value === undefined ? '' : value)
    .trim()
    .toLocaleLowerCase();
}






function isSameAuthor(nameA, emailA, nameB, emailB) {
  const email1 = normEmail(emailA);
  const email2 = normEmail(emailB);
  if (email1 && email2) {
    return email1 === email2 && normName(nameA) === normName(nameB);
  }
  return normName(nameA) === normName(nameB);
}








function shouldNotifyReply(parent, reply) {
  const p = parent || {};
  const r = reply || {};
  if (String(p.status || '') === 'spam') return false;
  return !isSameAuthor(p.author_name || p.authorName, p.author_email || p.authorEmail,
    r.author_name || r.authorName, r.author_email || r.authorEmail);
}

module.exports = { isSameAuthor, shouldNotifyReply, normName, normEmail };
