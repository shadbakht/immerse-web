# Immerse Interfaith (web)

The web reader for Immerse Interfaith, live at **<https://immerseinterfaith.app>**. Read sacred
texts from many traditions in 11 languages, search across them, and collect passages into
compilations with notes and cross-references.

Built with Next.js 16 (App Router), React, TypeScript and Tailwind CSS. Content and accounts are
in Supabase; subscriptions use Stripe.

## Related repos

| Repo | What it is |
|------|-----------|
| [`immerse-i18n`](https://github.com/shadbakht/immerse-i18n) | Interface text in all languages, shared with the mobile app |
| [`immerse-library`](https://github.com/shadbakht/immerse-library) | The texts as SQLite databases, for developers |

The iPhone, iPad and Android app is in a private repo.

## Run it locally

You need Node 24 and a Supabase project that has the Immerse tables.

```bash
git clone https://github.com/shadbakht/immerse-web.git
cd immerse-web
npm install
```

Create `.env.local`:

```bash
# Required
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<publishable key>

# Optional: where Stripe returns to; defaults to the live site
NEXT_PUBLIC_SITE_URL=http://localhost:3000

# Only for server routes that need them (never commit these)
SUPABASE_SERVICE_ROLE_KEY=
STRIPE_SECRET_KEY=
STRIPE_PRICE_ID=
STRIPE_LIFETIME_PRICE_ID=
STRIPE_WEBHOOK_SECRET=
```

Then run `npm run dev` and open <http://localhost:3000>.

## Checks

| Command | What it does |
|---------|--------------|
| `npm test` | Unit tests |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm run i18n:check` | Finds interface text that skips translation |
| `npm run rtl:check` | Checks right-to-left layout for Arabic and Persian |

## Deploying

Every push to `main` goes live through Vercel.

## Contact

<support@immerseinterfaith.app>
