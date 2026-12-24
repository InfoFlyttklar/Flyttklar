export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const data = req.body;

    // Basic validation
    if (!data.name || !data.email || !data.from || !data.to) {
      return res.status(400).json({ error: 'Obligatoriska fält saknas' });
    }

    // Create a unique token with all offer data (base64)
    const offerData = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      created: new Date().toISOString(),
      ...data
    };

    const token = Buffer.from(JSON.stringify(offerData)).toString('base64url');

    // Build the offer link (works on Vercel)
    const host = req.headers.host;
    const protocol = host.includes('localhost') ? 'http' : 'https';
    const offerUrl = `${protocol}://${host}/offert?token=${token}`;

    // Service label in Swedish
    const serviceMap = {
      flytt: 'Flytthjälp',
      stadning: 'Flyttstädning',
      paket: 'Flytt + Städning'
    };
    const serviceLabel = serviceMap[data.service] || data.service;

    // Volume label
    const volumeMap = {
      few: 'Bara några möbler',
      half: 'Cirka hälften av lägenheten',
      most: 'Nästan allt / hela lägenheten',
      unsure: 'Vet inte säkert'
    };
    const volumeLabel = volumeMap[data.volume] || data.volume;

    // Designed HTML email matching the site
    const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0; padding:0; background:#0a0f1a; font-family: Inter, system-ui, -apple-system, sans-serif;">
  <div style="max-width:560px; margin:0 auto; padding:32px 16px;">
    <!-- Header -->
    <div style="text-align:center; margin-bottom:28px;">
      <div style="display:inline-flex; align-items:center; gap:10px;">
        <div style="width:36px; height:36px; border-radius:10px; background:linear-gradient(135deg,#22d3ee,#0891b2); display:flex; align-items:center; justify-content:center; color:#fff; font-weight:700; font-size:18px;">F</div>
        <span style="font-size:22px; font-weight:700; color:#fff;">Flytt<span style="color:#22d3ee;">Klar</span></span>
      </div>
    </div>

    <!-- Card -->
    <div style="background:rgba(255,255,255,0.05); border:1px solid rgba(34,211,238,0.2); border-radius:24px; padding:32px 28px; color:#e2e8f0;">
      <div style="display:inline-block; background:rgba(34,211,238,0.15); color:#67e8f9; font-size:13px; padding:6px 12px; border-radius:999px; margin-bottom:16px;">
        Din offert är klar
      </div>
      <h1 style="margin:0 0 12px; font-size:26px; font-weight:800; color:#fff; line-height:1.2;">
        Hej ${data.name.split(' ')[0]}!
      </h1>
      <p style="margin:0 0 24px; color:#94a3b8; line-height:1.6; font-size:15px;">
        Tack för din förfrågan. Här är en sammanfattning och en länk till din personliga offert.
      </p>

      <!-- Summary -->
      <div style="background:rgba(255,255,255,0.04); border-radius:16px; padding:16px 18px; margin-bottom:24px; font-size:14px;">
        <div style="margin-bottom:8px;"><span style="color:#64748b;">Tjänst:</span> <strong style="color:#fff;">${serviceLabel}</strong></div>
        <div style="margin-bottom:8px;"><span style="color:#64748b;">Från:</span> <strong style="color:#fff;">${data.from}</strong></div>
        <div style="margin-bottom:8px;"><span style="color:#64748b;">Till:</span> <strong style="color:#fff;">${data.to}</strong></div>
        <div style="margin-bottom:8px;"><span style="color:#64748b;">Datum:</span> <strong style="color:#fff;">${data.date || '–'}</strong></div>
        <div><span style="color:#64748b;">Storlek:</span> <strong style="color:#fff;">${data.kvm || '–'} kvm</strong></div>
      </div>

      <!-- Button -->
      <div style="text-align:center; margin:28px 0 8px;">
        <a href="${offerUrl}" style="display:inline-block; background:linear-gradient(135deg,#06b6d4,#0891b2); color:#fff; text-decoration:none; font-weight:600; font-size:16px; padding:14px 32px; border-radius:999px; box-shadow:0 0 24px rgba(34,211,238,0.35);">
          Se offert →
        </a>
      </div>
      <p style="text-align:center; font-size:12px; color:#64748b; margin-top:12px;">
        Länken är personlig för dig.
      </p>
    </div>

    <!-- Footer -->
    <div style="text-align:center; margin-top:28px; font-size:12px; color:#475569;">
      FlyttKlar · Stockholm<br>
      Du får det här mejlet för att du begärde en offert.
    </div>
  </div>
</body>
</html>`;

    // Send via Resend
    // NOTE: Without a verified domain, Resend only allows sending to your account email.
    // Change "to" to data.email once you have a domain.
    const emailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: 'FlyttKlar <onboarding@resend.dev>', // Resend test sender
        to: ['info.flyttklar@gmail.com'], // Change to data.email later
        subject: `Din offert från FlyttKlar – ${serviceLabel}`,
        html
      })
    });

    const emailResult = await emailRes.json();

    if (!emailRes.ok) {
      console.error('Resend error:', emailResult);
      return res.status(500).json({ error: 'Kunde inte skicka mejl', details: emailResult });
    }

    return res.status(200).json({ success: true, offerUrl });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Serverfel' });
  }
}
