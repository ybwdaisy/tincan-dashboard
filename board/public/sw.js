self.addEventListener('push',event=>{
  const count=Number(event.data?.json().count)||1
  event.waitUntil(self.registration.showNotification('Tincan 任务提醒',{
    body:count+' 项任务需要关注',icon:'/icon.png',tag:'tincan-alerts'
  }))
})
self.addEventListener('notificationclick',event=>{
  event.notification.close()
  event.waitUntil(clients.openWindow('/?tab=attention'))
})
