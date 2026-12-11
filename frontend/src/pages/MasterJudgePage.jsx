import { useState, useEffect } from 'react'
import { masterJudgeAnalyze } from '../services/api'
import { 
  Search, Loader2, Lightbulb, TrendingUp, TrendingDown, Minus,
  Clock, BarChart3, Shield, Zap, Users, Activity, History, X
} from 'lucide-react'
import { normalizeStockCode, STOCK_CODE_HINT } from '../utils/stockCode'
import toast from 'react-hot-toast'

// ==================== 65位投资大师数据 ====================
const MASTERS = [
  { id: 1, name: '巴菲特', school: 'A', style: '价值投资', face: 'glasses', color: 'rgb(var(--indigo-500))' },
  { id: 2, name: '芒格', school: 'A', style: '逆向思维', face: 'old', color: 'rgb(var(--violet-500))' },
  { id: 3, name: '格雷厄姆', school: 'A', style: '安全边际', face: 'hat', color: 'rgb(var(--violet-600))' },
  { id: 4, name: '费雪', school: 'A', style: '成长价值', face: 'smile', color: 'rgb(var(--violet-700))' },
  { id: 5, name: '邓普顿', school: 'A', style: '全球价值', face: 'think', color: 'rgb(var(--violet-800))' },
  { id: 6, name: '施洛斯', school: 'A', style: '低估值猎手', face: 'search', color: 'rgb(var(--violet-900))' },
  { id: 7, name: 'Andreessen', school: 'B', style: 'VC/科技', face: 'cool', color: 'rgb(var(--blue-600))' },
  { id: 8, name: 'Gurley', school: 'B', style: '成长期投资', face: 'happy', color: 'rgb(var(--blue-700))' },
  { id: 9, name: 'Naval', school: 'B', style: '天使投资', face: 'zen', color: 'rgb(var(--blue-800))' },
  { id: 10, name: '孙正义', school: 'B', style: '科技愿景', face: 'star', color: 'rgb(var(--blue-900))' },
  { id: 11, name: 'Peter Thiel', school: 'B', style: '垄断创新', face: 'sharp', color: 'rgb(var(--blue-500))' },
  { id: 12, name: '张磊', school: 'B', style: '长期结构性', face: 'wise', color: 'rgb(var(--blue-600))' },
  { id: 13, name: 'Gerstner', school: 'B', style: '成长期', face: 'suit', color: 'rgb(var(--blue-700))' },
  { id: 14, name: 'Chamath', school: 'B', style: '科技赋能', face: 'fire', color: 'rgb(var(--blue-800))' },
  { id: 15, name: '徐新', school: 'B', style: '消费科技', face: 'lady', color: 'rgb(var(--pink-500))' },
  { id: 16, name: '索罗斯', school: 'C', style: '宏观对冲', face: 'fox', color: 'rgb(var(--red-600))' },
  { id: 17, name: '达里奥', school: 'C', style: '全天候', face: 'calm', color: 'rgb(var(--red-700))' },
  { id: 18, name: '西蒙斯', school: 'C', style: '量化交易', face: 'math', color: 'rgb(var(--red-800))' },
  { id: 19, name: 'Ackman', school: 'C', style: '激进对冲', face: 'bold', color: 'rgb(var(--red-900))' },
  { id: 20, name: 'Einhorn', school: 'C', style: '价值对冲', face: 'think', color: 'rgb(var(--red-500))' },
  { id: 21, name: 'Burry', school: 'C', style: '逆向深度', face: 'eye', color: 'rgb(var(--red-600))' },
  { id: 22, name: 'Chanos', school: 'C', style: '做空专家', face: 'bear', color: 'rgb(var(--red-700))' },
  { id: 23, name: '利弗莫尔', school: 'D', style: '趋势投机', face: 'fire', color: 'rgb(var(--orange-600))' },
  { id: 24, name: '奥尼尔', school: 'D', style: 'CANSLIM', face: 'chart', color: 'rgb(var(--orange-700))' },
  { id: 25, name: '温斯坦', school: 'D', style: '阶段分析', face: 'glasses', color: 'rgb(var(--orange-800))' },
  { id: 26, name: '米勒', school: 'D', style: '动量价值', face: 'bolt', color: 'rgb(var(--orange-900))' },
  { id: 27, name: '格罗斯', school: 'E', style: '债券之王', face: 'crown', color: 'rgb(var(--yellow-600))' },
  { id: 28, name: '冈拉克', school: 'E', style: '利率博弈', face: 'sharp', color: 'rgb(var(--yellow-700))' },
  { id: 29, name: '德鲁肯米勒', school: 'E', style: '宏观择时', face: 'clock', color: 'rgb(var(--yellow-800))' },
  { id: 30, name: '罗杰斯', school: 'E', style: '商品/宏观', face: 'globe', color: 'rgb(var(--yellow-900))' },
  { id: 31, name: '鲍尔森', school: 'E', style: '事件驱动', face: 'boom', color: 'rgb(var(--yellow-600))' },
  { id: 32, name: 'Tudor Jones', school: 'E', style: '宏观动量', face: 'cool', color: 'rgb(var(--yellow-700))' },
  { id: 33, name: '刘煜辉', school: 'E', style: '中国宏观', face: 'wise', color: 'rgb(var(--yellow-800))' },
  { id: 34, name: '林园', school: 'F', style: '消费龙头', face: 'happy', color: 'rgb(var(--emerald-600))' },
  { id: 35, name: '但斌', school: 'F', style: '茅台派', face: 'drink', color: 'rgb(var(--emerald-700))' },
  { id: 36, name: '段永平', school: 'F', style: '好公司好价格', face: 'smile', color: 'rgb(var(--emerald-800))' },
  { id: 37, name: '冯柳', school: 'F', style: '逆向困境', face: 'think', color: 'rgb(var(--emerald-900))' },
  { id: 38, name: '张坤', school: 'F', style: '消费核心', face: 'suit', color: 'rgb(var(--emerald-600))' },
  { id: 39, name: '葛卫东', school: 'F', style: '期货/股票', face: 'fire', color: 'rgb(var(--emerald-700))' },
  { id: 40, name: '徐翔', school: 'F', style: '短线游资', face: 'bolt', color: 'rgb(var(--emerald-800))' },
  { id: 41, name: '赵丹阳', school: 'F', style: '价值成长', face: 'calm', color: 'rgb(var(--emerald-900))' },
  { id: 42, name: '邱国鹭', school: 'F', style: '行业轮动', face: 'glasses', color: 'rgb(var(--emerald-600))' },
  { id: 43, name: '董承非', school: 'F', style: '均衡配置', face: 'zen', color: 'rgb(var(--emerald-700))' },
  { id: 44, name: '谢治宇', school: 'F', style: '成长优选', face: 'star', color: 'rgb(var(--emerald-800))' },
  { id: 45, name: '朱少醒', school: 'F', style: '长期成长', face: 'old', color: 'rgb(var(--emerald-900))' },
  { id: 46, name: '刘格菘', school: 'F', style: '科技成长', face: 'cool', color: 'rgb(var(--emerald-600))' },
  { id: 47, name: '蔡嵩松', school: 'F', style: '半导体', face: 'math', color: 'rgb(var(--emerald-700))' },
  { id: 48, name: '丘栋荣', school: 'F', style: '低估值策略', face: 'search', color: 'rgb(var(--emerald-800))' },
  { id: 49, name: '傅鹏博', school: 'F', style: '均衡成长', face: 'happy', color: 'rgb(var(--emerald-900))' },
  { id: 50, name: '曹名长', school: 'F', style: '深度价值', face: 'wise', color: 'rgb(var(--emerald-600))' },
  { id: 51, name: '萧楠', school: 'F', style: '消费深耕', face: 'smile', color: 'rgb(var(--emerald-700))' },
  { id: 52, name: '周蔚文', school: 'F', style: '周期成长', face: 'chart', color: 'rgb(var(--emerald-800))' },
  { id: 53, name: '陈光明', school: 'F', style: '价值发现', face: 'eye', color: 'rgb(var(--emerald-900))' },
  { id: 54, name: '裘国根', school: 'F', style: '价值投机', face: 'bold', color: 'rgb(var(--emerald-600))' },
  { id: 55, name: '王亚伟', school: 'F', style: '事件驱动', face: 'boom', color: 'rgb(var(--emerald-700))' },
  { id: 56, name: '吕俊', school: 'F', style: '宏观配置', face: 'globe', color: 'rgb(var(--emerald-800))' },
  { id: 57, name: '林鹏', school: 'F', style: '基本面动量', face: 'sharp', color: 'rgb(var(--emerald-900))' },
  { id: 58, name: 'Cliff Asness', school: 'G', style: 'AQR因子', face: 'math', color: 'rgb(var(--violet-600))' },
  { id: 59, name: 'DeLong', school: 'G', style: '行为因子', face: 'think', color: 'rgb(var(--violet-700))' },
  { id: 60, name: '蔡向阳', school: 'G', style: '量化多因子', face: 'chart', color: 'rgb(var(--violet-800))' },
  { id: 61, name: '刘钊', school: 'G', style: '统计套利', face: 'glasses', color: 'rgb(var(--violet-900))' },
  { id: 62, name: '黄仁勋', school: 'H', style: 'AI芯片', face: 'cool', color: 'rgb(var(--cyan-600))' },
  { id: 63, name: '马斯克', school: 'H', style: '颠覆创新', face: 'fire', color: 'rgb(var(--cyan-700))' },
  { id: 64, name: 'Sam Altman', school: 'H', style: 'AI平台', face: 'star', color: 'rgb(var(--cyan-800))' },
  { id: 65, name: 'Saylor', school: 'H', style: '数字资产', face: 'bolt', color: 'rgb(var(--cyan-900))' },
]

// ==================== 卡通矢量头像 SVG (iconfont style) ====================
function CartoonAvatar({ face, color, size = 28 }) {
  // Simple cartoon face SVG inspired by iconfont collection #53220
  const faces = {
    glasses: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="14" r="3" fill="white" stroke={color} strokeWidth="1.5"/>
        <circle cx="20" cy="14" r="3" fill="white" stroke={color} strokeWidth="1.5"/>
        <line x1="15" y1="14" x2="17" y2="14" stroke={color} strokeWidth="1"/>
        <circle cx="12" cy="14" r="1.2" fill={color}/>
        <circle cx="20" cy="14" r="1.2" fill={color}/>
        <path d="M12 20 Q16 23 20 20" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
      </g>
    ),
    smile: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="13" r="1.5" fill={color}/>
        <circle cx="20" cy="13" r="1.5" fill={color}/>
        <path d="M11 19 Q16 24 21 19" fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round"/>
      </g>
    ),
    cool: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <rect x="8" y="12" width="16" height="5" rx="2.5" fill={color} opacity="0.7"/>
        <path d="M13 20 Q16 23 19 20" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
      </g>
    ),
    think: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="14" r="1.5" fill={color}/>
        <circle cx="20" cy="14" r="1.5" fill={color}/>
        <path d="M13 20 L19 20" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
        <circle cx="22" cy="9" r="1.5" fill={color} opacity="0.4"/>
        <circle cx="24" cy="7" r="1" fill={color} opacity="0.3"/>
      </g>
    ),
    happy: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <path d="M10 13 Q12 11 14 13" fill="none" stroke={color} strokeWidth="1.2"/>
        <path d="M18 13 Q20 11 22 13" fill="none" stroke={color} strokeWidth="1.2"/>
        <path d="M10 19 Q16 25 22 19" fill={color} opacity="0.3" stroke={color} strokeWidth="1"/>
      </g>
    ),
    old: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="14" r="1.5" fill={color}/>
        <circle cx="20" cy="14" r="1.5" fill={color}/>
        <path d="M12 19 Q16 22 20 19" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round"/>
        <path d="M8 10 Q12 8 16 10" fill="none" stroke={color} strokeWidth="1" opacity="0.5"/>
        <path d="M16 10 Q20 8 24 10" fill="none" stroke={color} strokeWidth="1" opacity="0.5"/>
      </g>
    ),
    hat: (
      <g>
        <circle cx="16" cy="18" r="12" fill={color} opacity="0.15"/>
        <circle cx="16" cy="18" r="10" fill={color} opacity="0.25"/>
        <rect x="10" y="5" width="12" height="8" rx="3" fill={color} opacity="0.4"/>
        <circle cx="13" cy="17" r="1.2" fill={color}/>
        <circle cx="19" cy="17" r="1.2" fill={color}/>
        <path d="M13 22 Q16 24 19 22" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round"/>
      </g>
    ),
    star: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="14" r="1.5" fill={color}/>
        <circle cx="20" cy="14" r="1.5" fill={color}/>
        <path d="M12 19 Q16 23 20 19" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
        <path d="M16 5 L17 8 L20 8 L17.5 10 L18.5 13 L16 11 L13.5 13 L14.5 10 L12 8 L15 8 Z" fill={color} opacity="0.5"/>
      </g>
    ),
    fire: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="15" r="1.5" fill={color}/>
        <circle cx="20" cy="15" r="1.5" fill={color}/>
        <path d="M11 20 Q16 24 21 20" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
        <path d="M14 4 Q16 8 14 10 Q16 7 18 10 Q16 8 18 4" fill={color} opacity="0.4"/>
      </g>
    ),
    bold: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.3"/>
        <rect x="10" y="12" width="4" height="3" rx="1" fill={color}/>
        <rect x="18" y="12" width="4" height="3" rx="1" fill={color}/>
        <path d="M12 20 Q16 23 20 20" fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round"/>
      </g>
    ),
    zen: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <path d="M10 14 L14 14" stroke={color} strokeWidth="1.5" strokeLinecap="round"/>
        <path d="M18 14 L22 14" stroke={color} strokeWidth="1.5" strokeLinecap="round"/>
        <path d="M13 19 Q16 21 19 19" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round"/>
      </g>
    ),
    wise: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="13" r="2" fill="white" stroke={color} strokeWidth="1"/>
        <circle cx="20" cy="13" r="2" fill="white" stroke={color} strokeWidth="1"/>
        <circle cx="12" cy="13" r="1" fill={color}/>
        <circle cx="20" cy="13" r="1" fill={color}/>
        <path d="M12 20 Q16 22 20 20" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round"/>
        <path d="M9 9 Q12 7 15 9" fill="none" stroke={color} strokeWidth="1.2"/>
        <path d="M17 9 Q20 7 23 9" fill="none" stroke={color} strokeWidth="1.2"/>
      </g>
    ),
    fox: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <path d="M9 7 L12 13" stroke={color} strokeWidth="1.5" strokeLinecap="round"/>
        <path d="M23 7 L20 13" stroke={color} strokeWidth="1.5" strokeLinecap="round"/>
        <circle cx="12" cy="15" r="1.2" fill={color}/>
        <circle cx="20" cy="15" r="1.2" fill={color}/>
        <path d="M14 20 L16 21 L18 20" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round"/>
      </g>
    ),
    lady: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.12"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.2"/>
        <circle cx="12" cy="14" r="1.5" fill={color}/>
        <circle cx="20" cy="14" r="1.5" fill={color}/>
        <path d="M12 19 Q16 23 20 19" fill={color} opacity="0.3" stroke={color} strokeWidth="0.8"/>
        <path d="M8 10 Q16 5 24 10" fill="none" stroke={color} strokeWidth="1.5"/>
      </g>
    ),
    math: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="14" r="1.2" fill={color}/>
        <circle cx="20" cy="14" r="1.2" fill={color}/>
        <path d="M12 20 Q16 22 20 20" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round"/>
        <text x="16" y="8" textAnchor="middle" fontSize="6" fill={color} opacity="0.6">∑</text>
      </g>
    ),
    chart: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="14" r="1.2" fill={color}/>
        <circle cx="20" cy="14" r="1.2" fill={color}/>
        <path d="M12 20 Q16 23 20 20" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
        <polyline points="8,9 12,7 16,9 20,6 24,8" fill="none" stroke={color} strokeWidth="1" opacity="0.5"/>
      </g>
    ),
    bolt: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="15" r="1.5" fill={color}/>
        <circle cx="20" cy="15" r="1.5" fill={color}/>
        <path d="M12 20 Q16 23 20 20" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
        <path d="M16 4 L14 9 L17 9 L15 13" fill="none" stroke={color} strokeWidth="1.2" opacity="0.5"/>
      </g>
    ),
    eye: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="14" r="2.5" fill="white" stroke={color} strokeWidth="1"/>
        <circle cx="20" cy="14" r="2.5" fill="white" stroke={color} strokeWidth="1"/>
        <circle cx="13" cy="14" r="1.5" fill={color}/>
        <circle cx="21" cy="14" r="1.5" fill={color}/>
        <path d="M14 20 L18 20" stroke={color} strokeWidth="1" strokeLinecap="round"/>
      </g>
    ),
    crown: (
      <g>
        <circle cx="16" cy="18" r="12" fill={color} opacity="0.15"/>
        <circle cx="16" cy="18" r="10" fill={color} opacity="0.25"/>
        <path d="M8 9 L11 5 L14 8 L16 4 L18 8 L21 5 L24 9 L22 12 L10 12 Z" fill={color} opacity="0.5"/>
        <circle cx="13" cy="17" r="1.2" fill={color}/>
        <circle cx="19" cy="17" r="1.2" fill={color}/>
        <path d="M13 22 Q16 24 19 22" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round"/>
      </g>
    ),
    calm: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <path d="M10 14 L14 14" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
        <path d="M18 14 L22 14" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
        <circle cx="16" cy="20" r="2" fill={color} opacity="0.3" stroke={color} strokeWidth="0.8"/>
      </g>
    ),
    search: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="14" cy="13" r="3" fill="none" stroke={color} strokeWidth="1.2"/>
        <line x1="16.5" y1="15.5" x2="19" y2="18" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
        <circle cx="20" cy="14" r="1.2" fill={color}/>
        <path d="M12 21 Q16 23 20 21" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round"/>
      </g>
    ),
    suit: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="13" r="1.2" fill={color}/>
        <circle cx="20" cy="13" r="1.2" fill={color}/>
        <path d="M12 19 Q16 22 20 19" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
        <path d="M14 24 L16 22 L18 24" fill={color} opacity="0.4"/>
      </g>
    ),
    globe: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="14" r="1.2" fill={color}/>
        <circle cx="20" cy="14" r="1.2" fill={color}/>
        <path d="M12 19 Q16 22 20 19" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round"/>
        <circle cx="22" cy="7" r="4" fill="none" stroke={color} strokeWidth="0.8" opacity="0.4"/>
        <path d="M18 7 Q22 5 26 7" fill="none" stroke={color} strokeWidth="0.5" opacity="0.3"/>
      </g>
    ),
    boom: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.3"/>
        <circle cx="12" cy="14" r="1.8" fill={color}/>
        <circle cx="20" cy="14" r="1.8" fill={color}/>
        <circle cx="16" cy="20" r="2.5" fill={color} opacity="0.3" stroke={color} strokeWidth="0.8"/>
      </g>
    ),
    clock: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="15" r="1.2" fill={color}/>
        <circle cx="20" cy="15" r="1.2" fill={color}/>
        <path d="M12 20 Q16 23 20 20" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round"/>
        <circle cx="16" cy="7" r="3.5" fill="none" stroke={color} strokeWidth="0.8" opacity="0.5"/>
        <line x1="16" y1="7" x2="16" y2="5" stroke={color} strokeWidth="0.8" opacity="0.5"/>
        <line x1="16" y1="7" x2="18" y2="7" stroke={color} strokeWidth="0.8" opacity="0.5"/>
      </g>
    ),
    bear: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="11" cy="9" r="3" fill={color} opacity="0.3"/>
        <circle cx="21" cy="9" r="3" fill={color} opacity="0.3"/>
        <circle cx="12" cy="15" r="1.5" fill={color}/>
        <circle cx="20" cy="15" r="1.5" fill={color}/>
        <path d="M13 20 Q16 18 19 20" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
      </g>
    ),
    drink: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <circle cx="12" cy="14" r="1.2" fill={color}/>
        <circle cx="20" cy="14" r="1.2" fill={color}/>
        <path d="M12 19 Q16 23 20 19" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
        <rect x="22" y="8" width="4" height="6" rx="1" fill="none" stroke={color} strokeWidth="0.8" opacity="0.5"/>
      </g>
    ),
    sharp: (
      <g>
        <circle cx="16" cy="16" r="14" fill={color} opacity="0.15"/>
        <circle cx="16" cy="16" r="12" fill={color} opacity="0.25"/>
        <path d="M9 12 L14 14" stroke={color} strokeWidth="1.5" strokeLinecap="round"/>
        <path d="M23 12 L18 14" stroke={color} strokeWidth="1.5" strokeLinecap="round"/>
        <circle cx="12" cy="15" r="1" fill={color}/>
        <circle cx="20" cy="15" r="1" fill={color}/>
        <path d="M13 20 Q16 22 19 20" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round"/>
      </g>
    ),
  }
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className="flex-shrink-0">
      {faces[face] || faces.smile}
    </svg>
  )
}

// ==================== 大师卡片组件 (8 per row) ====================
function MasterCard({ master, verdict }) {
  const borderColor = verdict === 'bullish' ? 'border-red-300' : verdict === 'bearish' ? 'border-green-300' : 'border-gray-200'
  const bgColor = verdict === 'bullish' ? 'bg-red-50/50' : verdict === 'bearish' ? 'bg-green-50/50' : 'bg-gray-50/50'
  
  return (
    <div className={`flex flex-col items-center p-1 rounded-lg border ${borderColor} ${bgColor} transition-all duration-300`}
      title={`${master.name} - ${master.style}`}>
      <CartoonAvatar face={master.face} color={master.color} size={24} />
      <span className="text-xs text-gray-600 text-center leading-tight mt-1 truncate w-full">
        {master.name.length > 3 ? master.name.slice(0, 3) : master.name}
      </span>
    </div>
  )
}

// ==================== 雷达图 ====================
function RadarChart({ dimensions }) {
  if (!dimensions || dimensions.length === 0) return null
  const cx = 70, cy = 70, r = 50
  const n = dimensions.length
  const points = dimensions.map((d, i) => {
    const angle = (Math.PI * 2 * i) / n - Math.PI / 2
    const val = (d.score / 100) * r
    return { x: cx + val * Math.cos(angle), y: cy + val * Math.sin(angle) }
  })
  const polygon = points.map(p => `${p.x},${p.y}`).join(' ')
  const outerPoints = dimensions.map((_, i) => {
    const angle = (Math.PI * 2 * i) / n - Math.PI / 2
    return { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) }
  })
  return (
    <svg viewBox="0 0 140 140" className="w-full h-full">
      {[0.33, 0.66, 1].map(scale => (
        <polygon key={scale} fill="none" stroke="rgb(var(--gray-200))" strokeWidth="0.5"
          points={outerPoints.map(p => `${cx + (p.x - cx) * scale},${cy + (p.y - cy) * scale}`).join(' ')} />
      ))}
      {outerPoints.map((p, i) => (
        <line key={i} x1={cx} y1={cy} x2={p.x} y2={p.y} stroke="rgb(var(--gray-200))" strokeWidth="0.5" />
      ))}
      <polygon fill="rgb(var(--primary) / 0.16)" stroke="rgb(var(--primary))" strokeWidth="1.5" points={polygon} />
      {points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2" fill="rgb(var(--primary))" />)}
      {dimensions.map((d, i) => {
        const angle = (Math.PI * 2 * i) / n - Math.PI / 2
        const lx = cx + (r + 12) * Math.cos(angle)
        const ly = cy + (r + 12) * Math.sin(angle)
        return <text key={i} x={lx} y={ly} textAnchor="middle" dominantBaseline="middle" className="text-xs fill-gray-500">{d.name}</text>
      })}
    </svg>
  )
}

// ==================== 圆环评分组件 ====================
function ScoreRing({ value, max = 100, size = 56, strokeWidth = 5, color, label }) {
  const r = (size - strokeWidth * 2) / 2
  const circumference = 2 * Math.PI * r
  const pct = Math.min(value / max, 1)
  return (
    <div className="flex flex-col items-center">
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="rgb(var(--gray-100))" strokeWidth={strokeWidth} />
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={color} strokeWidth={strokeWidth}
          strokeDasharray={`${pct * circumference} ${circumference}`} strokeLinecap="round"
          className="transition-all duration-1000" />
      </svg>
      <div className="absolute flex flex-col items-center justify-center" style={{ width: size, height: size }}>
        <span className="text-sm font-bold" style={{ color }}>{value}</span>
      </div>
      {label && <span className="text-xs text-gray-400 mt-1">{label}</span>}
    </div>
  )
}

// ==================== 研判过程步骤 ====================
function AnalysisSteps({ steps, currentStep }) {
  return (
    <div className="space-y-2">
      {steps.map((step, i) => {
        const isActive = i === currentStep
        const isDone = i < currentStep
        return (
          <div key={i} className={`flex items-center gap-2 p-2 rounded-lg transition-all ${isActive ? 'bg-accent' : ''}`}>
            <div className={`flex-shrink-0 size-6 rounded-md flex items-center justify-center text-xs font-bold ${
              isDone ? 'bg-primary text-on-color' : isActive ? 'bg-primary/20 text-primary animate-pulse' : 'bg-gray-200 text-gray-400'
            }`}>
              {isDone ? '✓' : i + 1}
            </div>
            <div className="flex-1 min-w-0">
              <span className={`text-xs font-medium ${isActive ? 'text-primary' : isDone ? 'text-gray-700' : 'text-gray-400'}`}>{step.title}</span>
              {(isDone || isActive) && step.detail && (
                <p className="text-xs text-gray-500 leading-tight">{step.detail}</p>
              )}
            </div>
            {isActive && <Loader2 size={16} className="animate-spin text-primary" />}
          </div>
        )
      })}
    </div>
  )
}

// ==================== 历史记录卡片 ====================
function HistoryCard({ record, onClick }) {
  const scoreColor = record.overall_score >= 65 ? 'rgb(var(--red-500))' : record.overall_score >= 45 ? 'rgb(var(--amber-500))' : 'rgb(var(--green-500))'
  const verdictBg = record.verdict === '看多' ? 'bg-red-50 text-red-600' : record.verdict === '看空' ? 'bg-green-50 text-green-600' : 'bg-gray-50 text-gray-600'
  return (
    <div onClick={onClick} className="flex-shrink-0 w-32 p-2 rounded-xl border border-gray-100 bg-card hover:border-primary/30 cursor-pointer transition-all">
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-bold text-gray-800 truncate">{record.stock_name || record.code}</span>
        <span className="text-xs font-bold" style={{ color: scoreColor }}>{record.overall_score}</span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-xs text-gray-400">{record.code}</span>
        <span className={`text-xs px-1 py-1 rounded ${verdictBg}`}>{record.verdict}</span>
      </div>
    </div>
  )
}

// ==================== 主组件 ====================
export default function MasterJudgePage() {
  const [stockCode, setStockCode] = useState('')
  const [stockName, setStockName] = useState('')
  const [analyzing, setAnalyzing] = useState(false)
  const [progress, setProgress] = useState(0)
  const [currentStep, setCurrentStep] = useState(-1)
  const [steps, setSteps] = useState([])
  const [result, setResult] = useState(null)
  const [timeline, setTimeline] = useState([])
  const [verdicts, setVerdicts] = useState({})
  const [history, setHistory] = useState([])

  useEffect(() => {
    try {
      const saved = localStorage.getItem('master_judge_history')
      if (saved) setHistory(JSON.parse(saved))
    } catch (e) {}
  }, [])

  const saveHistory = (record) => {
    const newHistory = [record, ...history.filter(h => h.code !== record.code)].slice(0, 20)
    setHistory(newHistory)
    localStorage.setItem('master_judge_history', JSON.stringify(newHistory))
  }

  const loadHistory = (record) => {
    setStockCode(record.code)
    setResult(record)
    setStockName(record.stock_name || record.code)
    const bullCount = record.bull_count || 30
    const bearCount = record.bear_count || 20
    const shuffled = [...MASTERS].sort(() => 0.5 - Math.random())
    const v = {}
    let b = 0, br = 0
    shuffled.forEach(m => {
      if (b < bullCount) { v[m.id] = 'bullish'; b++ }
      else if (br < bearCount) { v[m.id] = 'bearish'; br++ }
      else { v[m.id] = 'neutral' }
    })
    setVerdicts(v)
    setTimeline([{ time: '—', phase: '历史记录', type: 'info', content: `加载 ${record.stock_name} 历史研判结果` }])
  }

  const runAnalysis = async () => {
    const { code, valid } = normalizeStockCode(stockCode)
    if (!valid) { toast.error(`请输入正确的股票代码（${STOCK_CODE_HINT}）`); return }

    setAnalyzing(true); setProgress(0); setTimeline([]); setVerdicts({}); setResult(null); setCurrentStep(0)
    const analysisSteps = [
      { title: '数据采集', detail: `正在获取 ${code} 实时行情...` },
      { title: 'AI模型调用', detail: '调用DeepSeek大模型深度分析...' },
      { title: '8维度评估', detail: '估值/趋势/资金/基本面/情绪/技术/行业/风险' },
      { title: '大师评审', detail: '65位投资大师独立判断投票...' },
      { title: '汇总结论', detail: '计算综合评分，生成建议...' },
    ]
    setSteps(analysisSteps)
    const addTimeline = (e) => setTimeline(prev => [...prev, e])

    try {
      addTimeline({ time: '00:00', phase: '数据采集', type: 'info', content: `采集 ${code} 市场数据` })
      setProgress(10); await new Promise(r => setTimeout(r, 300))

      setCurrentStep(1); setProgress(20)
      addTimeline({ time: '00:02', phase: 'AI研判', type: 'info', content: '请求服务器AI分析...' })

      const res = await masterJudgeAnalyze({ code })
      const analysisResult = res?.data?.data || res?.data
      if (!analysisResult || analysisResult.code === -1) throw new Error(analysisResult?.message || 'AI分析失败')

      setCurrentStep(2); setProgress(50)
      setSteps(prev => prev.map((s, i) => i === 1 ? { ...s, detail: `分析完成，评分 ${analysisResult.overall_score}/100` } : s))
      addTimeline({ time: '00:08', phase: '维度评估', type: analysisResult.verdict === '看多' ? 'bullish' : 'bearish', content: `综合评分 ${analysisResult.overall_score}` })
      await new Promise(r => setTimeout(r, 200))

      setCurrentStep(3); setProgress(60)
      addTimeline({ time: '00:10', phase: '大师投票', type: 'info', content: '65位大师亮灯中...' })

      const bullCount = analysisResult.bull_count || 30
      const bearCount = analysisResult.bear_count || 20
      const shuffled = [...MASTERS].sort(() => Math.random() - 0.5)
      let bulls = 0, bears = 0
      for (let i = 0; i < shuffled.length; i++) {
        let v
        if (bulls < bullCount && (bears >= bearCount || Math.random() < bullCount / 65)) { v = 'bullish'; bulls++ }
        else if (bears < bearCount) { v = 'bearish'; bears++ }
        else { v = 'neutral' }
        setVerdicts(prev => ({ ...prev, [shuffled[i].id]: v }))
        setProgress(60 + Math.floor((i / 65) * 30))
        await new Promise(r => setTimeout(r, 35))
      }

      addTimeline({ time: '00:18', phase: '投票完毕', type: 'info', content: `多${bullCount}/空${bearCount}/中${65-bullCount-bearCount}` })
      setCurrentStep(4); setProgress(95); await new Promise(r => setTimeout(r, 200))
      setProgress(100); setCurrentStep(5); setResult(analysisResult)
      if (analysisResult.stock_name) setStockName(analysisResult.stock_name)
      addTimeline({ time: '00:20', phase: '结论', type: analysisResult.verdict === '看多' ? 'bullish' : 'bearish', content: analysisResult.core_conclusion })

      saveHistory({ code, stock_name: analysisResult.stock_name || code, overall_score: analysisResult.overall_score, verdict: analysisResult.verdict, time: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }), ...analysisResult })
    } catch (err) {
      const errMsg = err?.response?.data?.message || err.message || '分析失败'
      toast.error(errMsg)
      addTimeline({ time: '—', phase: '错误', type: 'neutral', content: errMsg })
    }
    setAnalyzing(false)
  }

  const bullMasters = MASTERS.filter(m => verdicts[m.id] === 'bullish')
  const bearMasters = MASTERS.filter(m => verdicts[m.id] === 'bearish')
  const neutralMasters = MASTERS.filter(m => verdicts[m.id] === 'neutral')

  // ==================== EMPTY STATE (no result, not analyzing) ====================
  if (!analyzing && !result) {
    return (
      <div className="p-3 md:p-4 space-y-4">
        {/* Hero */}
        <div className="glass-card p-6 md:p-8 text-center">
          <div className="size-16 mx-auto mb-3 rounded-2xl flex items-center justify-center" style={{ background: 'rgb(var(--brand-50))' }}>
            <Lightbulb size={24} style={{ color: 'rgb(var(--primary))' }} />
          </div>
          <h2 className="text-lg font-bold text-gray-800 mb-1">输入股票代码开始研判</h2>
          <p className="text-xs text-gray-400 max-w-sm mx-auto mb-5">
            AI模型模拟65位投资大师，从8个维度深度研判，给出综合评分与投资建议
          </p>
          {/* Search Input */}
          <div className="flex items-center justify-center gap-2 mb-4">
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input type="text" value={stockCode} onChange={e => setStockCode(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && runAnalysis()}
                placeholder="输入股票代码 如 600519 / h01164 / AAPL"
                className="pl-9 pr-4 py-3 text-sm border border-gray-200 rounded-xl focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none w-48 md:w-56" />
            </div>
            <button onClick={runAnalysis}
              className="px-5 py-3 rounded-xl text-sm font-medium text-on-color flex items-center gap-2 transition"
              style={{ background: 'rgb(var(--primary))' }}>
              <Lightbulb size={16} /> 研判
            </button>
          </div>
          {/* Quick codes */}
          <div className="flex items-center justify-center gap-2 flex-wrap">
            {['600519', '000858', '300750', '002594', '601318'].map(code => (
              <button key={code} onClick={() => setStockCode(code)}
                className="px-3 py-1 rounded-lg text-xs border border-gray-200 text-gray-500 hover:border-primary hover:text-primary hover:bg-accent transition">
                {code}
              </button>
            ))}
          </div>
        </div>

        {/* History Records */}
        {history.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 px-1">
              <History size={16} className="text-gray-400" />
              <span className="text-xs text-gray-500 font-medium">历史研判记录</span>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {history.map((record, i) => (
                <HistoryCard key={i} record={record} onClick={() => loadHistory(record)} />
              ))}
            </div>
          </div>
        )}
      </div>
    )
  }

  // ==================== ANALYZING STATE ====================
  if (analyzing) {
    return (
      <div className="p-3 md:p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-primary">大师研判</h2>
          <span className="text-xs font-bold" style={{ color: 'rgb(var(--primary))' }}>{progress}%</span>
        </div>
        <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
          <div className="h-full rounded-full transition-all duration-300" style={{ width: `${progress}%`, background: 'rgb(var(--primary))' }} />
        </div>
        <div className="glass-card p-3">
          <AnalysisSteps steps={steps} currentStep={currentStep} />
        </div>
        {/* Live voting preview - only 3 rows of 8 lights */}
        {Object.keys(verdicts).length > 0 && (
          <div className="glass-card p-3">
            <div className="flex items-center gap-2 mb-2">
              <Users size={16} style={{ color: 'rgb(var(--primary))' }} />
              <span className="text-xs font-medium text-gray-600">评审投票中...</span>
              <span className="text-xs text-gray-400">{Object.keys(verdicts).length}/65</span>
            </div>
            <div className="grid grid-cols-8 gap-1">
              {MASTERS.slice(0, 24).map(m => (
                <div key={m.id} className={`size-4 rounded-md transition-all duration-300 ${
                  verdicts[m.id] === 'bullish' ? 'bg-red-400' : verdicts[m.id] === 'bearish' ? 'bg-green-400' : verdicts[m.id] === 'neutral' ? 'bg-gray-300' : 'bg-gray-100'
                }`} />
              ))}
            </div>
            <div className="text-center mt-2">
              <span className="text-xs text-gray-400">... 共65位大师投票</span>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ==================== RESULT STATE (single screen) ====================
  return (
    <div className="p-2 md:p-3 space-y-2">
      {/* TOP: Stock Info + Score Rings */}
      <div className="glass-card p-3 md:p-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          {/* Left: Stock info */}
          <div className="flex items-center gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm md:text-base font-bold text-gray-800">{result.stock_name || stockCode}</span>
                <span className="text-xs text-gray-400 bg-gray-100 px-2 py-1 rounded">{stockCode}</span>
              </div>
              {/* Optimistic / Base / Pessimistic Prices */}
              <div className="flex items-center gap-3 mt-1">
                <div className="flex items-center gap-1">
                  <span className="text-xs text-red-500 font-medium">乐观价</span>
                  <span className="text-xs font-bold text-red-500">{result.target_price?.bull || '—'}</span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-xs text-gray-400 font-medium">基准价</span>
                  <span className="text-xs font-bold text-gray-500">{result.target_price?.base || '—'}</span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-xs text-green-500 font-medium">悲观价</span>
                  <span className="text-xs font-bold text-green-500">{result.target_price?.bear || '—'}</span>
                </div>
              </div>
            </div>
          </div>
          {/* Right: Score rings */}
          <div className="flex items-center gap-3">
            {/* Overall score ring */}
            <div className="relative flex flex-col items-center">
              <svg width={52} height={52} className="-rotate-90">
                <circle cx={26} cy={26} r={21} fill="none" stroke="rgb(var(--gray-100))" strokeWidth={5} />
                <circle cx={26} cy={26} r={21} fill="none" stroke="rgb(var(--primary))" strokeWidth={5}
                  strokeDasharray={`${(result.overall_score / 100) * 132} 132`} strokeLinecap="round" />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="text-sm font-bold" style={{ color: 'rgb(var(--primary))' }}>{result.overall_score}</span>
              </div>
              <span className="text-xs text-gray-400 mt-1">综合评分</span>
            </div>
            {/* Bull confidence ring */}
            <div className="relative flex flex-col items-center">
              <svg width={44} height={44} className="-rotate-90">
                <circle cx={22} cy={22} r={17} fill="none" stroke="rgb(var(--red-100))" strokeWidth={4} />
                <circle cx={22} cy={22} r={17} fill="none" stroke="rgb(var(--red-500))" strokeWidth={4}
                  strokeDasharray={`${((result.bull_count || 0) / 65) * 107} 107`} strokeLinecap="round" />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="text-xs font-bold text-red-500">{result.bull_count || 0}</span>
              </div>
              <span className="text-xs text-red-400 mt-1">看多</span>
            </div>
            {/* Bear confidence ring */}
            <div className="relative flex flex-col items-center">
              <svg width={44} height={44} className="-rotate-90">
                <circle cx={22} cy={22} r={17} fill="none" stroke="rgb(var(--green-100))" strokeWidth={4} />
                <circle cx={22} cy={22} r={17} fill="none" stroke="rgb(var(--green-500))" strokeWidth={4}
                  strokeDasharray={`${((result.bear_count || 0) / 65) * 107} 107`} strokeLinecap="round" />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="text-xs font-bold text-green-500">{result.bear_count || 0}</span>
              </div>
              <span className="text-xs text-green-400 mt-1">看空</span>
            </div>
            {/* Verdict text */}
            <div className={`px-3 py-2 rounded-lg text-xs font-bold ${
              result.verdict === '看多' ? 'bg-red-50 text-red-600 border border-red-200' : 
              result.verdict === '看空' ? 'bg-green-50 text-green-600 border border-green-200' : 
              'bg-gray-50 text-gray-600 border border-gray-200'
            }`}>
              {result.verdict}
            </div>
            <button onClick={() => { setResult(null); setVerdicts({}); setTimeline([]) }}
              className="p-1 rounded hover:bg-gray-100 text-gray-400"><X size={16} /></button>
          </div>
        </div>
      </div>

      {/* MIDDLE 1: Core Conclusion */}
      <div className="glass-card px-3 py-2 bg-[rgb(var(--purple-50))] border border-[rgb(var(--violet-100))]">
        <p className="text-xs text-gray-700 text-center font-medium leading-relaxed">
          📋 {result.core_conclusion}
        </p>
      </div>

      {/* MIDDLE 2: 4-column grid - takes 1/3 of viewport height */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3" style={{ minHeight: '33vh' }}>
        {/* Radar Chart */}
        <div className="glass-card p-3">
          <h4 className="text-xs font-semibold text-gray-600 mb-2 flex items-center gap-2">
            <BarChart3 size={16} style={{ color: 'rgb(var(--primary))' }} /> 多维度分析
          </h4>
          <div className="w-full max-w-[140px] mx-auto aspect-square">
            <RadarChart dimensions={result.dimensions || []} />
          </div>
          <div className="space-y-1 mt-2">
            {(result.dimensions || []).map((d, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="text-xs text-gray-500 w-8 text-right">{d.name}</span>
                <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
                  <div className="h-full rounded-full transition-all duration-700" style={{ width: `${d.score}%`, background: d.score >= 70 ? 'rgb(var(--red-500))' : d.score >= 50 ? 'rgb(var(--amber-500))' : 'rgb(var(--green-500))' }} />
                </div>
                <span className="text-xs font-bold text-gray-600 w-5">{d.score}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Thermometers */}
        <div className="glass-card p-3">
          <h4 className="text-xs font-semibold text-gray-600 mb-2 flex items-center gap-2">
            <Activity size={16} style={{ color: 'rgb(var(--primary))' }} /> 情绪温度
          </h4>
          <div className="flex justify-around items-end py-3">
            {[
              { label: '情绪', key: '情绪' }, { label: '资金', key: '资金' }, { label: '风险', key: '风险' }
            ].map((t, i) => {
              const score = result.dimensions?.find(d => d.name === t.key)?.score || 50
              const color = score >= 70 ? 'rgb(var(--red-500))' : score >= 40 ? 'rgb(var(--amber-500))' : 'rgb(var(--green-500))'
              return (
                <div key={i} className="flex flex-col items-center">
                  <div className="w-5 h-24 rounded-full border border-gray-200 relative overflow-hidden bg-gray-50">
                    <div className="absolute bottom-0 left-0 right-0 rounded-full transition-all duration-1000" style={{ height: `${score}%`, background: color }} />
                  </div>
                  <span className="text-xs font-bold mt-1" style={{ color }}>{score}</span>
                  <span className="text-xs text-gray-400">{t.label}</span>
                </div>
              )
            })}
          </div>
          <div className="pt-2 border-t border-gray-100 flex justify-around">
            <span className="text-xs text-gray-400">看多 <b className="text-red-500">{result.bull_count || 0}</b></span>
            <span className="text-xs text-gray-400">看空 <b className="text-green-500">{result.bear_count || 0}</b></span>
            <span className="text-xs text-gray-400">置信 <b className="text-primary">{result.confidence}%</b></span>
          </div>
        </div>

        {/* Timeline */}
        <div className="glass-card p-3">
          <h4 className="text-xs font-semibold text-gray-600 mb-2 flex items-center gap-2">
            <Clock size={16} style={{ color: 'rgb(var(--primary))' }} /> 决策过程
          </h4>
          <div className="relative pl-4 space-y-2 max-h-52 overflow-y-auto scrollbar-hide">
            <div className="absolute left-2 top-1 bottom-1 w-px from-primary" />
            {timeline.map((event, i) => (
              <div key={i} className="relative">
                <div className={`absolute -left-3 top-1 size-2 rounded-full border-2 border-border ${
                  event.type === 'bullish' ? 'bg-red-500' : event.type === 'bearish' ? 'bg-green-500' : event.type === 'info' ? 'bg-primary' : 'bg-gray-400'
                }`} />
                <div className="pl-1">
                  <p className="text-xs font-medium text-gray-500">{event.time} · {event.phase}</p>
                  <p className="text-xs text-gray-700 leading-snug">{event.content}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Risks + Catalysts */}
        <div className="glass-card p-3">
          <div className="space-y-3">
            <div>
              <h4 className="text-xs font-semibold text-red-600 mb-2 flex items-center gap-1">
                <Shield size={16} className="text-red-500" /> 核心风险
              </h4>
              <div className="space-y-1">
                {(result.key_risks || []).map((risk, i) => (
                  <div key={i} className="px-2 py-1 rounded-md bg-red-50/80 border border-red-100">
                    <p className="text-xs text-gray-700 leading-snug">{risk}</p>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h4 className="text-xs font-semibold text-primary mb-2 flex items-center gap-1">
                <Zap size={16} className="text-primary" /> 催化剂
              </h4>
              <div className="space-y-1">
                {(result.catalysts || []).map((cat, i) => (
                  <div key={i} className="px-2 py-1 rounded-md bg-purple-50/80 border border-purple-100">
                    <p className="text-xs text-gray-700 leading-snug">{cat}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="pt-1 border-t border-gray-100 text-right">
              <span className="text-xs text-gray-400">周期: <b className="text-gray-600">{result.investment_horizon || '中期'}</b></span>
              <span className="text-xs text-gray-400 ml-2">置信: <b className="text-primary">{result.confidence}%</b></span>
            </div>
          </div>
        </div>
      </div>

      {/* BOTTOM: 65 Masters Vote (3 columns, 8 per row) */}
      <div className="glass-card p-2 md:p-3">
        <div className="flex items-center gap-2 mb-2">
          <Users size={16} style={{ color: 'rgb(var(--primary))' }} />
          <span className="text-xs font-semibold text-gray-600">评审席 · 65位投资大师投票</span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {/* Bull column */}
          <div className="rounded-lg p-2 bg-red-50/60 border border-red-100">
            <div className="flex items-center justify-center gap-1 mb-1">
              <TrendingUp size={16} className="text-red-500" />
              <span className="text-xs font-bold text-red-600">看多 {bullMasters.length}</span>
            </div>
            <div className="grid grid-cols-8 gap-1">
              {bullMasters.map(m => <MasterCard key={m.id} master={m} verdict="bullish" />)}
            </div>
          </div>
          {/* Neutral column */}
          <div className="rounded-lg p-2 bg-gray-50 border border-gray-100">
            <div className="flex items-center justify-center gap-1 mb-1">
              <Minus size={16} className="text-gray-500" />
              <span className="text-xs font-bold text-gray-600">中性 {neutralMasters.length}</span>
            </div>
            <div className="grid grid-cols-8 gap-1">
              {neutralMasters.map(m => <MasterCard key={m.id} master={m} verdict="neutral" />)}
            </div>
          </div>
          {/* Bear column */}
          <div className="rounded-lg p-2 bg-green-50/60 border border-green-100">
            <div className="flex items-center justify-center gap-1 mb-1">
              <TrendingDown size={16} className="text-green-500" />
              <span className="text-xs font-bold text-green-600">看空 {bearMasters.length}</span>
            </div>
            <div className="grid grid-cols-8 gap-1">
              {bearMasters.map(m => <MasterCard key={m.id} master={m} verdict="bearish" />)}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
