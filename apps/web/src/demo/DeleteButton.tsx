import { App, Button, Popconfirm } from 'antd'

export function DeleteButton({name, remove, description}: {name:string; remove:()=>Promise<void>; description?:string}) {
  const {message} = App.useApp()
  return <Popconfirm title={'删除「'+name+'」？'} description={description || '删除后将从列表移除，数据库保留原始记录。'}
    okText="确认删除" cancelText="取消" okButtonProps={{danger:true}} onConfirm={async ()=>{
      try {await remove();void message.success('已删除')} catch(error) {void message.error((error as Error).message)}
    }}>
    <Button size="small" type="link" danger aria-label={'删除 '+name}>删除</Button>
  </Popconfirm>
}
