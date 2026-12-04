export const ENV_OPTIONS = [
  { value: 'dev', label: '开发环境' },
  { value: 'staging', label: '预发环境' },
  { value: 'prod', label: '生产环境' }
]

export const REGION_OPTIONS = [
  { value: 'cn-east-1', label: '华东一区（上海）' },
  { value: 'cn-north-1', label: '华北一区（北京）' },
  { value: 'cn-south-1', label: '华南一区（广州）' },
  { value: 'ap-southeast-1', label: '亚太一区（新加坡）' }
]

export const DR_LEVEL_OPTIONS = [
  { value: 'single-az', label: '单可用区' },
  { value: 'multi-az', label: '同城多可用区' },
  { value: 'geo-active', label: '两地三中心双活' }
]

export const SLA_OPTIONS = [
  { value: '99.9', label: '99.9%' },
  { value: '99.95', label: '99.95%' },
  { value: '99.99', label: '99.99%' }
]

export const APPROVER_OPTIONS = [
  { value: 'ap_chen', label: '陈架构（SRE 总监）' },
  { value: 'ap_lin', label: '林安全（信息安全负责人）' },
  { value: 'ap_zhao', label: '赵云（云平台 VP）' }
]

export const DATA_LEVEL_OPTIONS = [
  { value: 'L1', label: 'L1 · 公开数据' },
  { value: 'L2', label: 'L2 · 内部受控' },
  { value: 'L3', label: 'L3 · 敏感业务数据' },
  { value: 'L4', label: 'L4 · 核心金融/隐私数据' }
]

export const ENCRYPTION_MODE_OPTIONS = [
  { value: 'platform-kms', label: '平台托管 KMS' },
  { value: 'dedicated-kms', label: '专属 KMS 实例' },
  { value: 'byok-hsm', label: '自带密钥（BYOK / HSM）' }
]

export const ACCESS_MODE_OPTIONS = [
  { value: 'eip', label: '弹性公网 IP 直连' },
  { value: 'alb-waf', label: '应用负载均衡 + WAF' }
]

export const WAF_POLICY_OPTIONS = [
  { value: 'standard', label: '标准防护策略' },
  { value: 'strict', label: '金融级严格防护' }
]

export const NOTIFY_CHANNEL_OPTIONS = [
  { value: 'wecom', label: '企业微信群通知' },
  { value: 'email', label: '邮件抄送干系人' },
  { value: 'webhook', label: '自定义 Webhook 回调' }
]

export const ROLE_OPTIONS = [
  { value: 'web', label: 'Web 接入层' },
  { value: 'api', label: '核心计算服务' },
  { value: 'db', label: '关系型数据库' },
  { value: 'cache', label: '分布式缓存' }
]

const DEPT_DOMAINS = [
  '金融风控',
  '零售增长',
  '基础架构',
  '数据智能',
  '供应链协同',
  '企业安全',
  '云原生平台',
  '客户体验',
  '支付清算',
  '商业化研发'
]

const DEPT_SUBS = ['核心研发组', '架构演进组', '稳定性保障组']

// Generate 120 realistic departments across 4 regions for ui_query pagination & context filtering
export const ALL_DEPARTMENTS = REGION_OPTIONS.flatMap((region, rIdx) =>
  DEPT_DOMAINS.flatMap((domain, dIdx) =>
    DEPT_SUBS.map((sub, sIdx) => {
      const code = `dept_${region.value.replace(/-/g, '_')}_${String(dIdx * 3 + sIdx + 1).padStart(2, '0')}`
      return {
        value: code,
        label: `${domain} · ${sub}（${region.label.split('（')[0]}）`,
        region: region.value,
        domain
      }
    })
  )
)

// 16 owners for paginated modal table picker
export const ALL_OWNERS = [
  { id: 'u_101', name: '张明远', role: '架构师', dept: '金融风控', email: 'zhangmy@example.com' },
  { id: 'u_102', name: '李思琪', role: '安全专家', dept: '企业安全', email: 'lisq@example.com' },
  { id: 'u_103', name: '王浩然', role: 'SRE 负责人', dept: '基础架构', email: 'wanghr@example.com' },
  { id: 'u_104', name: '周静怡', role: '技术经理', dept: '金融风控', email: 'zhoujy@example.com' },
  { id: 'u_105', name: '陈凯文', role: 'DBA', dept: '数据智能', email: 'chenkw@example.com' },
  { id: 'u_106', name: '林子墨', role: '前端负责人', dept: '客户体验', email: 'linzm@example.com' },
  { id: 'u_107', name: '赵若曦', role: '云平台专家', dept: '云原生平台', email: 'zhaorx@example.com' },
  { id: 'u_108', name: '孙博涵', role: '研发经理', dept: '支付清算', email: 'sunbh@example.com' },
  { id: 'u_109', name: '吴雨辰', role: '性能工程师', dept: '基础架构', email: 'wuyc@example.com' },
  { id: 'u_110', name: '郑嘉豪', role: '合规顾问', dept: '企业安全', email: 'zhengjh@example.com' },
  { id: 'u_111', name: '何婉清', role: '产品架构师', dept: '零售增长', email: 'hewq@example.com' },
  { id: 'u_112', name: '许景行', role: '网络专家', dept: '云原生平台', email: 'xujx@example.com' },
  { id: 'u_113', name: '马知遥', role: '算法工程师', dept: '数据智能', email: 'mazy@example.com' },
  { id: 'u_114', name: '朱清扬', role: '系统架构师', dept: '供应链协同', email: 'zhuqy@example.com' },
  { id: 'u_115', name: '胡承泽', role: '测试负责人', dept: '商业化研发', email: 'hucz@example.com' },
  { id: 'u_116', name: '郭诗涵', role: '运维专家', dept: '支付清算', email: 'guosh@example.com' }
]

export function calculateMonthlyCost(
  resources = [],
  bandwidthMbps = 0,
  publicAccess = false,
  { drLevel = '', accessMode = '', wafPolicy = '', encryptionMode = '' } = {}
) {
  const computeCost = resources.reduce((sum, row) => {
    const cpu = Number(row.cpu) || 0
    const mem = Number(row.memory) || 0
    const count = Number(row.count) || 0
    return sum + (cpu * 45 + mem * 18) * count
  }, 0)
  const drMultiplier = drLevel === 'geo-active' ? 1.8 : drLevel === 'multi-az' ? 1.25 : 1
  const netCost = publicAccess ? (Number(bandwidthMbps) || 0) * 28 : 0
  const wafCost =
    publicAccess && accessMode === 'alb-waf' ? (wafPolicy === 'strict' ? 1200 : 600) : 0
  const kmsCost =
    encryptionMode === 'byok-hsm' ? 900 : encryptionMode === 'dedicated-kms' ? 450 : 0
  return Math.round(computeCost * drMultiplier + netCost + wafCost + kmsCost)
}

export function createInitialOrder() {
  return {
    basic: {
      projectName: '',
      env: 'staging',
      region: 'cn-east-1',
      departmentId: '',
      launchDate: '',
      ownerEmail: ''
    },
    resources: [
      { rowId: 'res_1', role: 'web', cpu: 4, memory: 8, count: 2 }
    ],
    owners: [],
    compliance: {
      drLevel: '',
      backupRegion: '',
      sla: '',
      approver: '',
      publicAccess: false,
      accessMode: '',
      wafPolicy: '',
      bandwidthMbps: 50,
      cidrWhitelist: '',
      dataLevel: 'L2',
      encryptionMode: '',
      kmsKeyArn: '',
      securityReviewTicket: '',
      crossBorderFiling: ''
    },
    delivery: {
      notes: '',
      notifyStakeholders: true,
      notifyChannel: 'wecom',
      webhookUrl: ''
    }
  }
}
