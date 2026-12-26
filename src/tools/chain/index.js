/** 鏈條計算（#25／#35）。頁面與計算在 shared/drive，兩個工具共用。 */
import { mountDrive } from '../../shared/drive/page.js';

export const mount = (body, context) => mountDrive(body, { ...context, family: 'chain' });
