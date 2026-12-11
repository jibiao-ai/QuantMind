import { useState, useEffect } from 'react'
import { listUsers, createUser, updateUser, deleteUser } from '../services/api'
import { Users, Plus, Edit3, Trash2, Save, X, Shield, User } from 'lucide-react'
import toast from 'react-hot-toast'

export default function UsersPage() {
  const [users, setUsers] = useState([])
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({ username: '', password: '', display_name: '', email: '', role: 'user', is_active: true })

  useEffect(() => { load() }, [])

  const load = async () => {
    try {
      const res = await listUsers()
      if (res.code === 0) setUsers(res.data || [])
    } catch (e) {}
  }

  const handleSave = async () => {
    try {
      if (editing) {
        await updateUser(editing, form)
        toast.success('更新成功')
      } else {
        if (!form.username || !form.password) { toast.error('请填写用户名和密码'); return }
        await createUser(form)
        toast.success('创建成功')
      }
      setShowForm(false); setEditing(null); load()
    } catch (e) { toast.error('操作失败') }
  }

  const handleDelete = async (id) => {
    if (!confirm('确认删除？')) return
    await deleteUser(id); toast.success('已删除'); load()
  }

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-primary">用户管理</h1>
          <p className="text-xs text-gray-400 mt-1">管理平台用户和角色权限</p>
        </div>
        <button onClick={() => { setForm({ username: '', password: '', display_name: '', email: '', role: 'user', is_active: true }); setEditing(null); setShowForm(true) }}
          className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm text-on-color font-medium"
          style={{ background: 'rgb(var(--primary))' }}>
          <Plus size={16}/> 新建用户
        </button>
      </div>

      <div className="glass-card overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-gray-400 border-b border-gray-100 bg-gray-50/50">
              <th className="text-left p-3 font-medium">用户</th>
              <th className="text-left p-3 font-medium hidden sm:table-cell">邮箱</th>
              <th className="text-center p-2 md:p-3 font-medium whitespace-nowrap">角色</th>
              <th className="text-center p-2 md:p-3 font-medium whitespace-nowrap">状态</th>
              <th className="text-right p-2 md:p-3 font-medium whitespace-nowrap">操作</th>
            </tr>
          </thead>
          <tbody>
            {users.map(u => (
              <tr key={u.id} className="border-b border-gray-50 hover:bg-gray-50/50">
                <td className="p-3">
                  <div className="flex items-center gap-2">
                    <div className="size-8 rounded-md flex items-center justify-center text-xs text-on-color font-bold"
                      style={{ background: 'rgb(var(--primary))' }}>
                      {u.display_name?.[0] || u.username?.[0]}
                    </div>
                    <div>
                      <p className="text-gray-900 font-medium">{u.display_name || u.username}</p>
                      <p className="text-xs text-gray-400">@{u.username}</p>
                    </div>
                  </div>
                </td>
                <td className="p-3 text-gray-500 hidden sm:table-cell">{u.email || '-'}</td>
                <td className="p-2 md:p-3 text-center whitespace-nowrap">
                  <span className={`px-2 py-1 rounded text-xs font-medium ${u.role === 'admin' ? 'text-primary' : 'text-blue-600'}`}
                    style={u.role === 'admin' ? { background: 'rgb(var(--brand-50))' } : { background: 'rgb(var(--blue-50))' }}>
                    {u.role === 'admin' ? '管理员' : '用户'}
                  </span>
                </td>
                <td className="p-2 md:p-3 text-center whitespace-nowrap">
                  <span className={`px-2 py-1 rounded text-xs font-medium ${u.is_active ? 'bg-green-50 text-green-600' : 'bg-red-50 text-red-500'}`}>
                    {u.is_active ? '正常' : '禁用'}
                  </span>
                </td>
                <td className="p-2 md:p-3 text-right">
                  <div className="flex justify-end gap-1">
                    <button onClick={() => { setForm(u); setEditing(u.id); setShowForm(true) }}
                      className="p-2 rounded text-gray-400 hover:text-primary hover:bg-accent"><Edit3 size={16}/></button>
                    <button onClick={() => handleDelete(u.id)}
                      className="p-2 rounded text-gray-400 hover:text-red-500 hover:bg-red-50"><Trash2 size={16}/></button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 dark:bg-black/60">
          <div className="bg-card rounded-2xl p-6 w-full max-w-md border border-gray-200">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-gray-900">{editing ? '编辑用户' : '新建用户'}</h3>
              <button onClick={() => setShowForm(false)} className="text-gray-400 hover:text-gray-600"><X size={24}/></button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-gray-500 mb-1 block">用户名</label>
                <input value={form.username} onChange={e => setForm({...form, username: e.target.value})}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-gray-900 text-sm focus:border-primary focus:ring-2 focus:ring-primary/10 focus:outline-none" />
              </div>
              <div>
                <label className="text-xs text-gray-500 mb-1 block">密码{editing ? '(留空不修改)' : ''}</label>
                <input type="password" value={form.password || ''} onChange={e => setForm({...form, password: e.target.value})}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-gray-900 text-sm focus:border-primary focus:ring-2 focus:ring-primary/10 focus:outline-none" />
              </div>
              <div>
                <label className="text-xs text-gray-500 mb-1 block">显示名</label>
                <input value={form.display_name} onChange={e => setForm({...form, display_name: e.target.value})}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-gray-900 text-sm focus:border-primary focus:ring-2 focus:ring-primary/10 focus:outline-none" />
              </div>
              <div>
                <label className="text-xs text-gray-500 mb-1 block">邮箱</label>
                <input value={form.email} onChange={e => setForm({...form, email: e.target.value})}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-gray-900 text-sm focus:border-primary focus:ring-2 focus:ring-primary/10 focus:outline-none" />
              </div>
              <div>
                <label className="text-xs text-gray-500 mb-1 block">角色</label>
                <select value={form.role} onChange={e => setForm({...form, role: e.target.value})}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-gray-900 text-sm focus:border-primary focus:ring-2 focus:ring-primary/10 focus:outline-none">
                  <option value="user">用户</option>
                  <option value="admin">管理员</option>
                </select>
              </div>
              {editing && (
                <div className="flex items-center gap-2">
                  <label className="text-xs text-gray-500">账户状态</label>
                  <button type="button" onClick={() => setForm({...form, is_active: !form.is_active})}
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${form.is_active ? 'bg-green-500' : 'bg-gray-300'}`}>
                    <span className={`inline-block size-4 rounded-md bg-card transition-transform ${form.is_active ? 'translate-x-4' : 'translate-x-0.5'}`}/>
                  </button>
                  <span className={`text-xs font-medium ${form.is_active ? 'text-green-600' : 'text-red-500'}`}>
                    {form.is_active ? '正常' : '禁用'}
                  </span>
                </div>
              )}
              <div className="flex justify-end gap-3 pt-2">
                <button onClick={() => setShowForm(false)} className="px-4 py-2 rounded-xl text-sm text-gray-500 bg-gray-50 border border-gray-200">取消</button>
                <button onClick={handleSave} className="px-4 py-2 rounded-xl text-sm text-on-color font-medium" style={{ background: 'rgb(var(--primary))' }}>保存</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
