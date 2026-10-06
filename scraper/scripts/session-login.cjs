// Compatibility wrapper for the operator CLI; no HTTP request or API key.
if (process.argv[2]) process.env.LOGIN_INDEX = process.argv[2];
require('../dist/scraper-login.js');
