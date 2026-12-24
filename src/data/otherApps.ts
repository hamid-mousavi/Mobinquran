/**
 * فهرست برنامه‌های معرفی‌شده در بخش «سایر برنامه‌های ما» در صفحهٔ اصلی.
 * برای معرفی برنامهٔ جدید فقط یک آیتم به این فهرست اضافه کنید؛ نیازی به تغییر رابط کاربری نیست.
 */

export interface OtherAppItem {
  id: string;
  name: string;
  description: string;
  icon: string;
  downloadUrl: string;
  storeLabel: string;
}

export const OTHER_APPS: readonly OtherAppItem[] = [
  {
    id: 'mehrab',
    name: 'محراب',
    description: 'مفاتیح، قرآن، نهج‌البلاغه، صحیفه و ابزارهای کاربردی اسلامی',
    icon: '/other-apps/mehrab.png',
    downloadUrl: 'https://myket.ir/app/ir.mousavi.mehrab',
    storeLabel: 'دانلود از مایکت',
  },
];
