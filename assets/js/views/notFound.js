/* views/notFound.js · 404：保留全局框架，只换主区；M17 徽章晃动 */
import MotionKit from '../motion.js';

export default function createNotFound() {
  return {
    render() {
      return '<section class="notfound-view">'
        + '<div class="center404">'
        + '<b class="nf-badge" id="nfBadge">404</b>'
        + '<h3>调合失败了……</h3>'
        + '<p>这个页面也许还在梦境世界的某个角落。<br>要不要回工房重新出发？</p>'
        + '<a class="btn-primary" href="/" data-link>BACK TO HOME</a>'
        + '</div></section>';
    },
    mount() {
      // M17：600ms out-back / 延迟 200ms，关键帧与延迟在 motion.css 一处定义
      MotionKit.shake(document.getElementById('nfBadge'));
    },
    destroy() {}
  };
}
