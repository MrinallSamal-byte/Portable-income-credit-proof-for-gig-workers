const swiggy = require('./swiggy');
const ola = require('./ola');
const urbanCompany = require('./urbanCompany');
const generic = require('./generic');

const PARSERS = {
  swiggy,
  ola,
  urban_company: urbanCompany,
};

const PLATFORMS = [
  { key: 'swiggy', label: 'Swiggy' },
  { key: 'ola', label: 'Ola' },
  { key: 'urban_company', label: 'Urban Company' },
  { key: 'other', label: 'Other' },
];

function parse(platformKey, text) {
  const parser = PARSERS[platformKey] || generic;
  return parser.parse(text);
}

module.exports = { parse, PLATFORMS };
