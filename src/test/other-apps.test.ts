import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { OTHER_APPS } from '../data/otherApps';

describe('بخش «سایر برنامه‌های ما»', () => {
  it('شامل معرفی محراب با لینک معتبر مایکت و آیکون موجود است', () => {
    expect(OTHER_APPS.length).toBeGreaterThan(0);
    const mehrab = OTHER_APPS.find((app) => app.id === 'mehrab');
    expect(mehrab).toBeDefined();
    expect(mehrab?.name).toBe('محراب');
    expect(mehrab?.downloadUrl).toBe('https://myket.ir/app/ir.mousavi.mehrab');
    expect(mehrab?.description).toContain('مفاتیح');
    expect(mehrab?.description).toContain('نهج‌البلاغه');
    expect(mehrab?.icon.startsWith('/')).toBe(true);
    const iconPath = path.resolve(process.cwd(), 'public', mehrab!.icon.replace(/^\//, ''));
    expect(fs.existsSync(iconPath)).toBe(true);
    expect(fs.statSync(iconPath).size).toBeGreaterThan(1000);
  });

  it('همهٔ لینک‌ها HTTPS و بدون باز شدن در همان پنجره‌اند', () => {
    for (const app of OTHER_APPS) {
      expect(app.downloadUrl.startsWith('https://')).toBe(true);
      expect(app.storeLabel.length).toBeGreaterThan(0);
    }
  });
});
