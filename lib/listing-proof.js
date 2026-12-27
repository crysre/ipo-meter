'use strict';

const { validDate } = require('./parse');
const { addDays } = require('./derive');

const pastIssues = 'https://www.nseindia.in/api/public-past-issues';
const notices = 'https://www.bsesme.com/NoticesnCirculars/Notices.aspx';
const noticePattern = /^https:\/\/www\.bseindia\.com\/downloads\/UploadDocs\/Notices\/((\d{8})-\d+)\/\1\.pdf$/;

function openUrl(exchange, date) {
  const day = date.replaceAll('-', '');
  if (exchange === 'NSE') {
    return 'https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_' + day + '_F_0000.csv.zip';
  }
  return 'https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_' + day + '_F_0000.CSV';
}

function noticeFor(url, day) {
  const stamp = noticePattern.exec(url)?.[2];
  if (!stamp || !validDate(day)) return false;
  const date = stamp.slice(0, 4) + '-' + stamp.slice(4, 6) + '-' + stamp.slice(6);
  return validDate(date) && date <= day && date >= addDays(day, -10);
}

// The exchange, series, symbol, trading day and primary documents must still
// describe this debut when restoring a cached result or mirroring the API.
function matches(item, proof, fetchedAt) {
  if (!proof || !item.symbol || proof.key !== item.key || proof.symbol !== item.symbol || proof.listingDate !== item.listingDate ||
      !validDate(item.listingDate) || !/^INE[A-Z0-9]{9}$/.test(proof.isin) ||
      !Number.isSafeInteger(proof.volume) || proof.volume <= 0 ||
      proof.openUrl !== openUrl(proof.exchange, item.listingDate)) return false;
  const checked = Date.parse(proof.checkedAt);
  if (!(checked >= Date.parse(item.listingDate + 'T00:00:00+05:30') && checked <= Date.parse(fetchedAt))) return false;
  if (proof.exchange === 'NSE') {
    return proof.issueUrl === pastIssues &&
      (item.type === 'SME' ? ['SM', 'ST'] : ['EQ', 'BE']).includes(proof.series);
  }
  return proof.exchange === 'BSE' && item.type === 'SME' && ['M', 'MT'].includes(proof.series) &&
    /^\d{6}$/.test(proof.scripCode) && noticeFor(proof.issueUrl, item.listingDate);
}

module.exports = { pastIssues, notices, openUrl, noticeFor, matches };
