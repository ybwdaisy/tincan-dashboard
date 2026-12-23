import {fixture} from './fixture.mjs'
import {server} from '../../board/server.mjs'
import {query} from '../../board/data.mjs'
import {mkdtempSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
const db=join(mkdtempSync(join(tmpdir(),'tincan-preview-')),'demo.db')
const agents=fixture(db)
const host='127.0.0.1:17689'
server({host,db,push:{},readState:()=>({agents,rows:query(db),now:Date.now()})}).listen(17689,'127.0.0.1')
