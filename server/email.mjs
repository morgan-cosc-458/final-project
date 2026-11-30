export function makeEmailSender(env) {
  if (env.NODE_ENV !== 'production' && env.LOCAL_EMAIL_CODES === '1' &&
      (!env.HOST || ['127.0.0.1', 'localhost', '::1'].includes(env.HOST))) {
    return async (_email, code) => console.log(`Local Bear Marketplace sign-in code: ${code}`);
  }
  return async (email, code) => {
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) throw new Error('Email is not configured');
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: email, subject: 'Your Bear Marketplace sign-in code',
        text: `Your Bear Marketplace sign-in code is ${code}. It expires in 10 minutes.` }),
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) throw new Error('The provider rejected the email');
  };
}
