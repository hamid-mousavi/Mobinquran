/**
 * کلید عمومی VAPID برای اشتراک Web Push اعلان «تفسیر آیهٔ روز».
 * این کلید عمومی است و جفت خصوصی آن فقط در متغیر محیطی VAPID_PRIVATE_KEY روی سرور نگهداری می‌شود.
 */
export const VAPID_PUBLIC_KEY =
  'BExi__yDWoFM8WrEtzkUDcj4U6rgI7yQ3ZF5LwO5Vv6byOEGOdsI5d0qaubOv0F4evbnijBiHZJY6-9UBn1BGZc';

/** ساعت ارسال اعلان در Cron سرور (به وقت تهران / ۰۴:۳۰ UTC = ۰۸:۰۰ تهران) */
export const DAILY_TAFSIR_TIME_LABEL = 'هر روز ساعت ۰۸:۰۰ به وقت تهران';
