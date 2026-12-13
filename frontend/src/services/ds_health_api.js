// v2.8.0 数据源健康度面板（只读）
import api from './api'

export const getDsHealthSummary = (params) => api.get('/ds-health/summary', { params })
// range: 1h | 24h | 7d
export const getDsHealthTimeseries = (params) => api.get('/ds-health/timeseries', { params })
export const getDsHealthEvents = (params) => api.get('/ds-health/events', { params })
