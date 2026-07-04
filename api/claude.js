import dotenv from 'dotenv';

dotenv.config();

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Only POST is allowed.' });
    return;
  }

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    res.status(500).json({ error: 'Missing ANTHROPIC_API_KEY environment variable.' });
    return;
  }

  const body = req.body;
  if (!body || !body.messages) {
    res.status(400).json({ error: 'Request must include { messages, max_tokens } in the body.' });
    return;
  }

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        ...body,
      }),
    });

    const data = await response.json();
    const status = response.ok ? 200 : response.status;
    res.status(status).json(data);
  } catch (error) {
    res.status(502).json({ error: 'Unable to reach Anthropic API.', details: error.message });
  }
}
