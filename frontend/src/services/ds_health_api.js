// v2.8.0 数据源健康度面板（只读）
import api from './api'

export const getDsHealthSummary = (params) => api.get('/ds-health/summary', { params })
