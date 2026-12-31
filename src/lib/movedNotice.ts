import type { FirstUseHintKey } from './useFirstUseHint';

// Shown in the Library after the move from immerseresearch.app: books imported
// on the website live in the browser (lib/importedBooksDb), which keeps them per
// address, so they did not follow. The new address cannot see whether there were
// any, hence "if you had". Web-only and temporary, so the copy lives here rather
// than in @immerse/i18n. Delete this file, components/MovedNotice and the
// 'movedImports' hint key after NOTICE_ENDS.
const NEW_HOST = 'immerseinterfaith.app';
const NOTICE_ENDS = Date.parse('2027-04-01T00:00:00Z');

export const MOVED_HINT: FirstUseHintKey = 'movedImports';

export function movedNoticeActive(host: string, now: number): boolean {
  return host === NEW_HOST && now < NOTICE_ENDS;
}

export const MOVED_NOTICE: Record<string, string> = {
  en: 'Immerse has moved to a new web address. If you had imported your own books on the website, please import them again here.',
  es: 'Immerse se ha mudado a una nueva dirección web. Si habías importado tus propios libros en el sitio web, vuelve a importarlos aquí.',
  fr: 'Immerse a changé d’adresse web. Si vous aviez importé vos propres livres sur le site, veuillez les importer à nouveau ici.',
  de: 'Immerse hat eine neue Webadresse. Wenn Sie auf der Website eigene Bücher importiert hatten, importieren Sie sie hier bitte erneut.',
  pt: 'O Immerse mudou de endereço na web. Se você havia importado seus próprios livros no site, importe-os novamente aqui.',
  ru: 'У Immerse новый веб-адрес. Если вы импортировали на сайте свои книги, импортируйте их здесь ещё раз.',
  tr: 'Immerse yeni bir web adresine taşındı. Web sitesinde kendi kitaplarınızı içe aktardıysanız lütfen onları burada yeniden içe aktarın.',
  zh: 'Immerse 已迁移到新网址。如果你曾在网站上导入过自己的书籍，请在这里重新导入。',
  fa: 'نشانی وب Immerse تغییر کرده است. اگر کتاب‌های خود را در وب‌سایت وارد کرده بودید، لطفاً آن‌ها را دوباره اینجا وارد کنید.',
  ar: 'انتقل Immerse إلى عنوان ويب جديد. إذا كنت قد أضفت كتبك الخاصة على الموقع، فيُرجى إضافتها هنا مرة أخرى.',
  hi: 'Immerse का वेब पता बदल गया है। यदि आपने वेबसाइट पर अपनी पुस्तकें आयात की थीं, तो कृपया उन्हें यहाँ फिर से आयात करें।',
};
