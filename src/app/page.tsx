import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import AppShell from '@/components/AppShell';

const title = 'Immerse Interfaith – Sacred texts from all traditions';
const description =
  'Read and search sacred texts from all traditions: Bahá’í, Buddhist, Christian, Hindu, Islamic, Jewish, Zoroastrian and more. Free in your browser, on iPhone and on Android.';

// Home page only. The canonical must not move to the root layout: every page
// without its own would inherit it and tell Google it is a copy of '/'.
// openGraph/twitter replace the layout's objects whole, so images are repeated.
export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: '/' },
  openGraph: {
    title,
    description,
    url: '/',
    siteName: 'Immerse Interfaith',
    type: 'website',
    images: [{ url: '/immerse-icon.png', width: 1024, height: 1024 }],
  },
  twitter: { card: 'summary', title, description, images: ['/immerse-icon.png'] },
};

// The landing page for everyone, signed in or not — a signed-out visitor
// gets AppShell in guest mode (defaults to the Library tab, see AppShell)
// instead of being bounced to /login first. `proxy.ts` treats '/' as public
// for the same reason; keep both in sync.
export default async function Home() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  return <AppShell user={user} />;
}
