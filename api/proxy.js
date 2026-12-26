export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Range');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const targetUrl = req.query.url;
  if (!targetUrl) {
    return res.status(400).json({ error: 'يرجى تمرير الرابط عبر المعامل ?url=' });
  }

  try {
    const decodedUrl = decodeURIComponent(targetUrl);
    const parsedTarget = new URL(decodedUrl);

    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Referer': `${parsedTarget.origin}/`,
      'Origin': parsedTarget.origin,
      'Accept': '*/*'
    };

    let response = await fetch(decodedUrl, { headers, redirect: 'follow' });
    let contentType = response.headers.get('content-type') || '';
    let finalUrl = response.url;

    if (contentType.includes('application/json')) {
      const jsonData = await response.json();
      const streamLink = jsonData.url || jsonData.stream || jsonData.streamUrl || jsonData.file || jsonData.source || jsonData.m3u8;

      if (!streamLink) {
        return res.status(502).json({ error: 'لم يتم العثور على رابط بث داخل استجابة JSON', data: jsonData });
      }

      const nextHeaders = { ...headers };
      if (jsonData.referer) {
        nextHeaders['Referer'] = jsonData.referer;
        nextHeaders['Origin'] = new URL(jsonData.referer).origin;
      }

      response = await fetch(streamLink, { headers: nextHeaders, redirect: 'follow' });
      contentType = response.headers.get('content-type') || '';
      finalUrl = response.url;
    }

    if (
      contentType.includes('mpegurl') ||
      contentType.includes('x-mpegurl') ||
      finalUrl.includes('.m3u8')
    ) {
      const m3u8Text = await response.text();
      const baseUrl = finalUrl.substring(0, finalUrl.lastIndexOf('/') + 1);
      const protocol = req.headers['x-forwarded-proto'] || 'https';
      const host = req.headers.host;
      const proxyBase = `${protocol}://${host}/api/proxy?url=`;

      const rewrittenM3u8 = m3u8Text
        .split('\n')
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) {
            return line.replace(/URI="([^"]+)"/g, (match, uri) => {
              const absUri = uri.startsWith('http') ? uri : new URL(uri, baseUrl).href;
              return `URI="${proxyBase}${encodeURIComponent(absUri)}"`;
            });
          }
          const absoluteSegmentUrl = trimmed.startsWith('http')
            ? trimmed
            : new URL(trimmed, baseUrl).href;
          return `${proxyBase}${encodeURIComponent(absoluteSegmentUrl)}`;
        })
        .join('\n');

      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      return res.status(200).send(rewrittenM3u8);
    }

    res.setHeader('Content-Type', contentType || 'application/octet-stream');
    const arrayBuffer = await response.arrayBuffer();
    return res.status(response.status).send(Buffer.from(arrayBuffer));

  } catch (error) {
    return res.status(500).json({ error: 'فشل جلب البث', details: error.message });
  }
}
