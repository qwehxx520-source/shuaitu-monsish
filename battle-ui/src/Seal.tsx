/** 战报胜/败/平印章（素材为黑底，用屏幕混合去底） */
export default function Seal({ result, size = 64 }: { result: 'win' | 'lose' | 'draw'; size?: number }) {
  const src = result === 'win' ? '/ui/seal_win.png' : result === 'lose' ? '/ui/seal_lose.png' : '/ui/seal_draw.png'
  return <img className="seal-img" style={{ height: size, mixBlendMode: 'screen' }} src={src} alt="" />
}
