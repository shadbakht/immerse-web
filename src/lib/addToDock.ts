// Safari on a Mac can install the site (File > Add to Dock) but gives a page no
// way to open that dialog, so the sidebar's Install App button never shows there
// (lib/useInstallPrompt). This tip says where the menu item is instead.
// Web-only copy, so it lives here rather than in @immerse/i18n. The menu names
// are Safari's own, read from its translations; macOS has no Persian, so the
// Persian tip names the English menus.

/** Safari 17+ (the first with Add to Dock) on a Mac; not iPad, which reports
 *  itself as a Mac but has a touch screen, and not already installed. */
export function canAddToDock(ua: string, maxTouchPoints: number, standalone: boolean): boolean {
  if (standalone || maxTouchPoints > 1 || !/Macintosh/.test(ua)) return false;
  if (/Chrom(e|ium)|CriOS|Edg|OPR|Firefox|FxiOS/.test(ua)) return false;
  const version = ua.match(/Version\/(\d+)[\d.]* Safari\//);
  return !!version && Number(version[1]) >= 17;
}

export const ADD_TO_DOCK: Record<string, { label: string; tip: string }> = {
  en: { label: 'Add to Dock', tip: 'In the menu bar at the top of your screen, choose File\u00a0> Add to Dock.' },
  es: { label: 'Añadir al Dock', tip: 'En la barra de menús, en la parte superior de la pantalla, elige Archivo\u00a0> Añadir al Dock.' },
  fr: { label: 'Ajouter au Dock', tip: 'Dans la barre des menus, en haut de l’écran, choisissez Fichier\u00a0> Ajouter au Dock.' },
  de: { label: 'Zum Dock hinzufügen', tip: 'Wählen Sie in der Menüleiste oben auf dem Bildschirm Ablage\u00a0> Zum Dock hinzufügen.' },
  pt: { label: 'Adicionar ao Dock', tip: 'Na barra de menus, na parte superior da tela, escolha Arquivo\u00a0> Adicionar ao Dock.' },
  ru: { label: 'Добавить в Dock', tip: 'В строке меню вверху экрана выберите «Файл»\u00a0> «Добавить в Dock».' },
  tr: { label: 'Dock’a Ekle', tip: 'Ekranın üst kısmındaki menü çubuğundan Dosya\u00a0> Dock’a Ekle’yi seçin.' },
  zh: { label: '添加到程序坞', tip: '在屏幕顶部的菜单栏中，选取“文件”>“添加到程序坞”。' },
  fa: { label: 'افزودن به Dock', tip: 'در نوار منوی بالای صفحه، منوی «File» را باز کنید و «Add to Dock» را انتخاب کنید.' },
  ar: { label: 'الإضافة إلى شريط الأيقونات', tip: 'من شريط القوائم أعلى الشاشة، افتح قائمة «ملف» ثم اختر «الإضافة إلى شريط الأيقونات».' },
  hi: { label: 'Dock में जोड़ें', tip: 'स्क्रीन के ऊपर मौजूद मेनू बार में फ़ाइल\u00a0> Dock में जोड़ें चुनें।' },
};
