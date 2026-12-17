import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = fileURLToPath(new URL('../../', import.meta.url));
const image = 'ghcr.io/dmy5156/postmill';
const hash = data => createHash('sha256').update(data).digest('hex');
const assert = (ok, message) => { if (!ok) throw new Error(message); };
export function settings(e, revision, needsImage = true) {
  assert(/^[0-9a-f]{40}$/.test(revision) && e.STAGE_COMMIT === revision, 'Checkout revision mismatch');
  if (needsImage) assert(/^[0-9a-f]{64}$/.test(e.STAGE_DIGEST || ''), 'Invalid fork digest');
  assert(/^staging[.-][a-z0-9-]+(\.[a-z0-9-]+)+$/.test(e.STAGE_HOST || ''), 'Use a dedicated staging hostname');
  assert(isAbsolute(e.STAGE_SOURCE_DIR || '') && !resolve(e.STAGE_SOURCE_DIR).startsWith(root), 'Keep source archives outside checkout');
  const secrets = ['JWT_SECRET','ENCRYPTION_KEY','STAGE_DB_PASSWORD','STAGE_REDIS_PASSWORD'];
  for (const key of secrets) assert(/^[a-f0-9]{64}$/.test(e[key] || ''), 'Expected 32 random hex bytes for '+key);
  assert(new Set(secrets.map(k => e[k])).size === secrets.length,'Use independent secrets');
  for (const k of ['INNGEST_SIGNING_KEY','INNGEST_EVENT_KEY']) assert(e[k]?.length >= 20,'Missing staging '+k);
  const origin = 'https://' + e.STAGE_HOST;
  const env = { ...e, NEXT_PUBLIC_VERSION:revision, NEXT_PUBLIC_BRAND_ORIGIN:origin,
    NEXT_PUBLIC_BRAND_API:origin, NEXT_PUBLIC_BRAND_SOURCE:origin+'/source/'+revision+'.tar.gz' };
  for (const key of ['NAME','COMPANY','SUPPORT','TERMS','PRIVACY','DOCS'])
    assert(env['NEXT_PUBLIC_BRAND_'+key]?.trim(), 'Missing brand '+key);
  return env;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, file] = process.argv.slice(2);
  assert(['archive','build','config','up','verify'].includes(mode) && file,'Usage: node deploy/staging/release.mjs archive|build|config|up|verify /absolute/staging.env');
  const git = (...args) => execFileSync('git',args,{cwd:root,maxBuffer:256*1024*1024});
  const sha = git('rev-parse','HEAD').toString().trim();
  const input = parseEnv(readFileSync(file,"utf8"));
  const allowed = parseEnv(readFileSync(new URL("./staging.env.example", import.meta.url),"utf8"));
  assert(Object.keys(input).every(k => Object.hasOwn(allowed,k)), "Unknown staging setting");
  const env = settings(input, sha, !["archive","build"].includes(mode));
  const publicArgs = ['VERSION',...['NAME','COMPANY','SUPPORT','TERMS','PRIVACY','DOCS','ORIGIN','API','SOURCE'].map(k=>'BRAND_'+k)].map(k=>'NEXT_PUBLIC_'+k);
  const publicEnv = Object.fromEntries(publicArgs.map(k=>[k,env[k]]));
  execFileSync(process.execPath,['tools/check-brand.mjs'],{cwd:root,env:publicEnv,stdio:'inherit'});
  const docker = (...args) => execFileSync('docker',args,{cwd:root,env:{...process.env,...env},stdio:'inherit'});
  const compose = (...args) => docker('compose','--env-file','/dev/null','-p','creatorkit-staging','-f','deploy/staging/compose.yaml','-f','deploy/staging/compose.staging.yaml',...args);
  const archive = resolve(env.STAGE_SOURCE_DIR,sha+'.tar.gz');
  const bytes = git('archive','--format=tar.gz',sha);
  if (mode==='archive') {
    mkdirSync(env.STAGE_SOURCE_DIR,{recursive:true});
    writeFileSync(archive,bytes,{flag:'wx',mode:0o644});
    console.log(sha,hash(bytes));
  } else if(mode==='build') {
    assert(!git('status','--porcelain').length,'Use a clean checkout');
    assert(hash(readFileSync(archive))===hash(bytes),'Source mismatch');
    execFileSync('docker',['build','--label','org.opencontainers.image.revision='+sha,
      ...publicArgs.flatMap(k=>['--build-arg',k+'='+env[k]]),'-t',image+':'+sha,'-'],
      {input:bytes,cwd:root,stdio:['pipe','inherit','inherit']});
  } else {
    compose('config','--quiet');
    if (mode!=='config') {
      assert(hash(readFileSync(archive))===hash(bytes),'Local archive mismatch');
      const ref=image+'@sha256:'+env.STAGE_DIGEST;
      if(mode==='up') docker('pull',ref);
      const inspect = (kind,id) => JSON.parse(execFileSync('docker',[kind,'inspect',id]))[0];
      const built = inspect('image',ref);
      assert(built.Config.Labels?.['org.opencontainers.image.revision']===sha,'Image revision mismatch');
      for(const key of publicArgs) assert(built.Config.Env.includes(key+'='+env[key]),'Image mismatch '+key);
      if(mode==='up') compose('up','-d','--wait');
      if(mode==='verify') {
        const id = execFileSync('docker',['ps','-q','--filter','label=com.docker.compose.project=creatorkit-staging','--filter','label=com.docker.compose.service=app']).toString().trim();
        assert(id && inspect('container',id).Image===built.Id,'Running image mismatch');
        const res=await fetch(env.NEXT_PUBLIC_BRAND_SOURCE,{redirect:'error',signal:AbortSignal.timeout(60000)});
        assert(res.ok && hash(Buffer.from(await res.arrayBuffer()))===hash(bytes),'Anonymous source mismatch');
        console.log('Verified source',sha,hash(bytes));
      }
    }
  }
}
