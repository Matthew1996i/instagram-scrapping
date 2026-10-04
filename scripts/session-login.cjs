require('dotenv/config');

async function main() {
  const login = Number(process.argv[2]);
  if (!Number.isSafeInteger(login) || login < 1) throw new Error('Provide a login index starting at 1');
  if (!process.env.API_KEY) throw new Error('API_KEY is required');
  const response = await fetch(`http://127.0.0.1:${process.env.PORT || 3004}/session/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.API_KEY },
    body: JSON.stringify({ login }), signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Login recovery was not started (HTTP ${response.status})`);
  const status = await response.json();
  console.log(JSON.stringify({ login, state: status.state, manualLogin: status.manualLogin }));
  console.log('Complete verification in the visible browser or SSH-tunneled console: http://127.0.0.1:6080/vnc.html');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
