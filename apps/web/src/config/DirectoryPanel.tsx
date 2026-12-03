import { useEffect, useState } from 'react'
import { Alert, Card, Table } from 'antd'
import { configApi, problem } from './api'

type Member={id:string;username:string;label:string}

export default function DirectoryPanel(){
  const [members,setMembers]=useState<Member[]>()
  const [error,setError]=useState('')
  useEffect(()=>{configApi<Member[]>('directory').then(setMembers).catch(e=>setError(problem(e)))},[])
  return <section className="config-page"><h1>成员目录</h1>
    {error && <Alert type="error" showIcon title={error}/>}
    <Card styles={{body:{padding:0}}}><Table<Member> rowKey="id" pagination={false} loading={!members && !error}
      dataSource={members} columns={[{title:'姓名',dataIndex:'label'},{title:'账号',dataIndex:'username'}]}/></Card>
  </section>
}
