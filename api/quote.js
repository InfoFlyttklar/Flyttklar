import { calculatePrice } from './price.js';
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

    // Real driving time + distance. Home base is Stockholm.
    // Extra legs + milersättning only if distance >= 50 mil from home or between addresses.
    let driveMinutes = 30;
    let distanceKm = 0;
    let fromCounty = '';
    let toCounty = '';
    try {
      const geo = async (addr) => {
        try {
          const url = 'https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=1&q=' + encodeURIComponent(addr + ', Sweden');
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 4000);
          const r = await fetch(url, { 
            headers: { 'User-Agent': 'FlyttKlar/1.0 (contact@flyttklar.se)' },
            signal: controller.signal
          });
          clearTimeout(timeout);
          if (!r.ok) return null;
          const j = await r.json();
          if (!j || !j[0]) return null;
          return {
            lat: j[0].lat,
            lon: j[0].lon,
            county: (j[0].address && (j[0].address.county || j[0].address.state)) || ''
          };
        } catch (e) {
          return null;
        }
      };

      const [a, b, stockholm] = await Promise.all([
        geo(data.from),
        geo(data.to),
        geo('Stockholm, Sweden')
      ]);

      if (a) fromCounty = a.county || '';
      if (b) toCounty = b.county || '';

      if (a && b) {
        const route = async (coords) => {
          try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 5000);
            const r = await fetch('https://router.project-osrm.org/route/v1/driving/' + coords + '?overview=false', { signal: controller.signal });
            clearTimeout(timeout);
            if (!r.ok) return null;
            const j = await r.json();
            if (!j.routes || !j.routes[0]) return null;
            return {
              km: Math.round(j.routes[0].distance / 1000),
              min: Math.round(j.routes[0].duration / 60)
            };
          } catch (e) {
            return null;
          }
        };

        // Direct From -> To
        const direct = await route(a.lon + ',' + a.lat + ';' + b.lon + ',' + b.lat);
        const directKm = direct ? direct.km : 0;
        const directMin = direct ? direct.min : 30;

        // Stockholm -> From
        let homeToFromKm = 0;
        if (stockholm) {
          const home = await route(stockholm.lon + ',' + stockholm.lat + ';' + a.lon + ',' + a.lat);
          if (home) homeToFromKm = home.km;
        }

        const homeToFromMil = homeToFromKm / 10;
        const directMil = directKm / 10;
        const needsFullRoute = homeToFromMil >= 50 || directMil >= 50;

        if (needsFullRoute && stockholm) {
          const coords = [
            stockholm.lon + ',' + stockholm.lat,
            a.lon + ',' + a.lat,
            b.lon + ',' + b.lat,
            stockholm.lon + ',' + stockholm.lat
          ].join(';');
          const full = await route(coords);
          if (full) {
            driveMinutes = full.min;
            distanceKm = full.km;
          } else {
            driveMinutes = directMin;
            distanceKm = directKm;
          }
        } else {
          driveMinutes = directMin;
          distanceKm = directKm;
        }
      }
    } catch (e) {
      console.error('Drive time lookup failed', e);
    }

    const price = calculatePrice(data, driveMinutes, distanceKm, fromCounty, toCounty);
    offerData.price = price;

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
      most: 'Nästan allt / Allt',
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
<body style="margin:0; padding:0; background:#070b14; font-family: Inter, system-ui, -apple-system, sans-serif;">
  <div style="max-width:600px; margin:0 auto; padding:48px 20px 64px;">
    <!-- Header -->
    <div style="text-align:center; margin-bottom:36px;">
      <div style="display:inline-flex; align-items:center; gap:12px;">
        <div style="width:42px; height:42px; border-radius:12px; background:linear-gradient(135deg,#22d3ee,#0891b2); display:flex; align-items:center; justify-content:center; color:#fff; font-weight:800; font-size:20px; box-shadow:0 0 20px rgba(34,211,238,0.4);">F</div>
        <span style="font-size:24px; font-weight:800; color:#fff; letter-spacing:-0.3px;">Flytt<span style="color:#22d3ee;">Klar</span></span>
      </div>
    </div>

    <!-- Main card -->
    <div style="background:linear-gradient(180deg, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0.03) 100%); border:1px solid rgba(34,211,238,0.25); border-radius:28px; padding:40px 32px; color:#e2e8f0; box-shadow:0 20px 60px rgba(0,0,0,0.4);">
      <div style="text-align:center; margin-bottom:28px;">
        <div style="display:inline-block; background:rgba(34,211,238,0.15); color:#67e8f9; font-size:13px; font-weight:600; padding:8px 16px; border-radius:999px; letter-spacing:0.3px;">
          Din offert är klar
        </div>
      </div>

      <h1 style="margin:0 0 16px; font-size:32px; font-weight:800; color:#fff; line-height:1.15; text-align:center;">
        Hej ${data.name.split(' ')[0]}!
      </h1>
      <p style="margin:0 0 32px; color:#94a3b8; line-height:1.7; font-size:16px; text-align:center; max-width:420px; margin-left:auto; margin-right:auto;">
        Tack för din förfrågan. Vi har sammanställt en personlig offert baserad på dina uppgifter.
      </p>

      <!-- Summary card -->
      <div style="background:rgba(0,0,0,0.25); border:1px solid rgba(255,255,255,0.06); border-radius:20px; padding:24px; margin-bottom:32px;">
        <div style="font-size:12px; color:#64748b; text-transform:uppercase; letter-spacing:1px; margin-bottom:16px; font-weight:600;">Sammanfattning</div>
        <table style="width:100%; border-collapse:collapse; font-size:15px;">
          <tr><td style="padding:10px 0; color:#64748b; width:110px;">Tjänst</td><td style="padding:10px 0; color:#fff; font-weight:600;">${serviceLabel}</td></tr>
          <tr><td style="padding:10px 0; color:#64748b;">Från</td><td style="padding:10px 0; color:#fff;">${data.from}</td></tr>
          <tr><td style="padding:10px 0; color:#64748b;">Till</td><td style="padding:10px 0; color:#fff;">${data.to}</td></tr>
          <tr><td style="padding:10px 0; color:#64748b;">Datum</td><td style="padding:10px 0; color:#fff;">${data.date || '–'}</td></tr>
          <tr><td style="padding:10px 0; color:#64748b;">Storlek</td><td style="padding:10px 0; color:#fff;">${data.kvm || '–'} kvm</td></tr>
          <tr><td style="padding:10px 0; color:#64748b;">Omfattning</td><td style="padding:10px 0; color:#fff;">${volumeLabel}</td></tr>
          <tr><td style="padding:10px 0; color:#64748b;">Beräknat pris</td><td style="padding:10px 0; color:#22d3ee; font-weight:700; font-size:18px;">${price.total.toLocaleString('sv-SE')} kr</td></tr>
        </table>
        <div style="margin-top:12px; font-size:12px; color:#64748b;">
          ${price.movers} flyttare · ${price.trucks} lastbil${price.trucks>1?'ar':''} · ca ${price.totalHours} timmar<br>
          Inkl. moms efter RUT${price.ob ? ' · Helg/röd dag +50%' : ''}
        </div>
      </div>

      <!-- CTA -->
      <div style="text-align:center; margin:36px 0 12px;">
        <a href="${offerUrl}" style="display:inline-block; background:linear-gradient(135deg,#06b6d4 0%, #0891b2 100%); color:#fff; text-decoration:none; font-weight:700; font-size:17px; padding:16px 40px; border-radius:999px; box-shadow:0 0 32px rgba(34,211,238,0.45);">
          Se offert →
        </a>
      </div>
      <p style="text-align:center; font-size:13px; color:#64748b; margin:8px 0 0;">
        Länken är personlig för dig
      </p>
    </div>

    <!-- Footer -->
    <div style="text-align:center; margin-top:40px; font-size:13px; color:#475569; line-height:1.6;">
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
