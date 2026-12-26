/** 皮帶計算（HTD-5M）。頁面與計算在 shared/drive，兩個工具共用。 */
import { mountDrive } from '../../shared/drive/page.js';

export const mount = (body, context) => mountDrive(body, { ...context, family: 'belt' });
