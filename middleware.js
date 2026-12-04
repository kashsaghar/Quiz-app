// Vercel Edge Middleware. Runs on every request matching `config.matcher`,
// BEFORE the SPA rewrite in vercel.json. Real browsers get the normal app
// (we return nothing, so the request continues as usual); link-preview bots
// (WhatsApp, iMessage, Messenger, Slack, Discord, Twitter/X, etc.) never run
// the React app's JS, so they only ever see whatever is in a plain HTML
// <head> -- this hands them one with the right title/image per link instead
// of the generic one baked into index.html.
//
// Quiz/exam titles are public data already (see "quizzes_public_read" /
// "theory_exams_public_read" in supabase/schema.sql and theory_schema.sql),
// so reading them here with the anon key is no different from a student
// opening the link themselves.

export const config = {
  matcher: ['/', '/quiz/:path*', '/theory/:path*'],
}

const BOT_UA =
  /facebookexternalhit|Facebot|WhatsApp|TelegramBot|Twitterbot|Slackbot|Discordbot|LinkedInBot|Pinterest|vkShare|redditbot|SkypeUriPreview|Googlebot|bingbot|Applebot|iMessage|Line\/|Viber|snapchat/i

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function previewPage({ title, description, image, pageUrl }) {
  const safeTitle = escapeHtml(title)
  const safeDescription = escapeHtml(description)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${safeTitle}</title>
<meta name="description" content="${safeDescription}" />
<meta property="og:type" content="website" />
<meta property="og:title" content="${safeTitle}" />
<meta property="og:description" content="${safeDescription}" />
<meta property="og:image" content="${image}" />
<meta property="og:url" content="${pageUrl}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${safeTitle}" />
<meta name="twitter:description" content="${safeDescription}" />
<meta name="twitter:image" content="${image}" />
</head>
<body>
<a href="${pageUrl}">${safeTitle}</a>
</body>
</html>`
}

export default async function middleware(request) {
  const ua = request.headers.get('user-agent') || ''
  if (!BOT_UA.test(ua)) return // real visitor -- let the SPA load as normal

  const url = new URL(request.url)
  const siteOrigin = `${url.protocol}//${url.host}`
  const image = `${siteOrigin}/og-logo.png`
  const brand = 'Teachers Chalk Exam Portal'

  const segments = url.pathname.split('/').filter(Boolean) // e.g. ['quiz', '<id>']

  if (segments.length === 2 && (segments[0] === 'quiz' || segments[0] === 'theory')) {
    const [kind, id] = segments
    const table = kind === 'theory' ? 'theory_exams' : 'quizzes'
    const SUPABASE_URL = (process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
    const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY

    let title = brand
    if (SUPABASE_URL && ANON_KEY) {
      try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}&select=title`, {
          headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
        })
        if (res.ok) {
          const rows = await res.json()
          if (rows?.[0]?.title) title = `${rows[0].title} — Teachers Chalk`
        }
      } catch {
        // Supabase unreachable -- fall back to the generic brand title below.
      }
    }

    const description =
      kind === 'theory'
        ? 'Tap to open this theory exam, download the paper, and submit your answers.'
        : 'Tap to open this quiz and start answering.'

    return new Response(previewPage({ title, description, image, pageUrl: url.toString() }), {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  }

  if (segments.length === 0) {
    return new Response(
      previewPage({
        title: brand,
        description: 'Create and share quizzes and theory exams with your students.',
        image,
        pageUrl: url.toString(),
      }),
      { headers: { 'content-type': 'text/html; charset=utf-8' } }
    )
  }

  // Any other bot-visited path (e.g. /quiz/:id/edit, /theory/:id/results)
  // falls through to the normal SPA -- those aren't links meant to be shared.
}
