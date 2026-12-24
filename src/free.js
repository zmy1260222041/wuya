/** 网页的地址 → 它的免费中转。只有从这些地址打开才有“免费试用”和操作日志；别处（本机、claude.ai、别人自己部署的）没有，要自己填 key。
 *  中转也只收这些网页发来的请求。怎么部署见 worker/free/README.md */
const RELAY = {
  'https://zmy1260222041.github.io': 'https://wuya-free.zmy1260222041.workers.dev',
};
export const FREE_URL = RELAY[globalThis.location?.origin] || '';
