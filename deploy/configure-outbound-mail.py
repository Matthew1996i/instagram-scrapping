"""Install a private, send-only Postfix/OpenDKIM endpoint for Lince on this VPS."""
import datetime
import grp
import ipaddress
import json
import os
import pathlib
import pwd
import re
import shutil
import subprocess

os.umask(0o077)
root = pathlib.Path('/opt/lince-mail')
root.mkdir(mode=0o700, exist_ok=True)
backup = root / 'backups' / datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
backup.mkdir(parents=True, mode=0o700)
for source in ['/etc/postfix', '/etc/opendkim.conf', '/etc/opendkim', '/opt/instagram-api/.env']:
    p = pathlib.Path(source)
    if p.exists():
        target = backup / p.name
        if p.is_dir(): shutil.copytree(p, target)
        else: shutil.copy2(p, target)

def run(args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)

def write(path, text, mode=0o600):
    p = pathlib.Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text)
    p.chmod(mode)
    return p

networks = subprocess.check_output(['docker','network','ls','-q'],text=True).splitlines()
existing = subprocess.run(['docker','network','inspect','lince-mail'],capture_output=True,text=True)
if existing.returncode:
    for network in json.loads(subprocess.check_output(['docker','network','inspect',*networks],text=True)):
        for config in network['IPAM'].get('Config') or []:
            if config.get('Subnet') and ipaddress.ip_network(config['Subnet']).version == 4:
                assert not ipaddress.ip_network(config['Subnet']).overlaps(ipaddress.ip_network('172.31.250.0/29')), 'SMTP network overlaps an existing network'
    run(['docker','network','create','--internal','--subnet','172.31.250.0/29','--gateway','172.31.250.1','--label','com.docker.compose.network=lince-mail','--label','com.docker.compose.project=instagram-production','lince-mail'])
else:
    n = json.loads(existing.stdout)[0]
    assert n['Internal'] and n['IPAM']['Config'][0]['Subnet'] == '172.31.250.0/29'

# Suppress package service auto-starts until the private listener is configured.
policy = pathlib.Path('/usr/sbin/policy-rc.d')
prior = policy.read_bytes() if policy.exists() else None
prior_mode = policy.stat().st_mode & 0o777 if policy.exists() else None
write(policy, '#!/bin/sh\nexit 101\n', 0o755)
try:
    run(['debconf-set-selections'], input='postfix postfix/main_mailer_type select Local only\npostfix postfix/mailname string mail.stellavia.com.br\n', text=True)
    with (backup / 'install.log').open('w') as log:
        run(['apt-get','update'],stdout=log,stderr=subprocess.STDOUT)
        run(['apt-get','install','-y','--no-install-recommends','postfix','opendkim','opendkim-tools','ca-certificates','openssl'],env={**os.environ,'DEBIAN_FRONTEND':'noninteractive'},stdout=log,stderr=subprocess.STDOUT)
finally:
    if prior is None: policy.unlink()
    else: policy.write_bytes(prior); policy.chmod(prior_mode)

print('Packages installed; configuring private TLS and DKIM.',flush=True)
tls = root / 'tls'; tls.mkdir(mode=0o700, exist_ok=True)
if not (tls/'ca.key').exists():
    with (backup/'openssl.log').open('w') as log:
        run(['openssl','req','-x509','-newkey','rsa:3072','-sha256','-nodes','-days','3650','-subj','/CN=Lince Private SMTP CA','-keyout',str(tls/'ca.key'),'-out',str(tls/'ca.crt')],stdout=log,stderr=subprocess.STDOUT)
        run(['openssl','req','-new','-newkey','rsa:3072','-nodes','-subj','/CN=mail.stellavia.com.br','-keyout',str(tls/'server.key'),'-out',str(tls/'server.csr')],stdout=log,stderr=subprocess.STDOUT)
        write(tls/'server.ext','subjectAltName=DNS:mail.stellavia.com.br,IP:172.31.250.1\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n')
        run(['openssl','x509','-req','-in',str(tls/'server.csr'),'-CA',str(tls/'ca.crt'),'-CAkey',str(tls/'ca.key'),'-CAcreateserial','-out',str(tls/'server.crt'),'-days','825','-sha256','-extfile',str(tls/'server.ext')],stdout=log,stderr=subprocess.STDOUT)
(tls/'ca.crt').chmod(0o644)
# Postfix uses a host-local certificate copy; the private CA key stays outside /etc.
shutil.copy2(tls/'server.key','/etc/postfix/lince-server.key')
shutil.copy2(tls/'server.crt','/etc/postfix/lince-server.crt')
pathlib.Path('/etc/postfix/lince-server.key').chmod(0o600)
pathlib.Path('/etc/postfix/lince-server.crt').chmod(0o644)
selector='lince202610'
keys=pathlib.Path('/etc/opendkim/keys/stellavia.com.br');keys.mkdir(parents=True,exist_ok=True)
if not (keys/(selector+'.private')).exists():
    run(['opendkim-genkey','-b','2048','-s',selector,'-d','stellavia.com.br','-D',str(keys)])
pathlib.Path('/etc/opendkim').chmod(0o755)
uid=pwd.getpwnam('opendkim').pw_uid;gid=grp.getgrnam('opendkim').gr_gid
for p in [pathlib.Path('/etc/opendkim/keys'),keys]:os.chown(p,uid,gid);p.chmod(0o700)
key=keys/(selector+'.private');os.chown(key,uid,gid);key.chmod(0o600)
write('/etc/opendkim/key.table',f'{selector}._domainkey.stellavia.com.br stellavia.com.br:{selector}:{key}\n',0o644)
write('/etc/opendkim/signing.table',f'noreply@stellavia.com.br {selector}._domainkey.stellavia.com.br\n',0o644)
write('/etc/opendkim/trusted.hosts','127.0.0.1\n172.31.250.2\n',0o644)
write('/etc/opendkim.conf','''Syslog yes
SyslogSuccess yes
LogWhy yes
UMask 007
UserID opendkim
PidFile /run/opendkim/opendkim.pid
Mode s
Canonicalization relaxed/simple
OversignHeaders From
Socket inet:8891@127.0.0.1
KeyTable /etc/opendkim/key.table
SigningTable refile:/etc/opendkim/signing.table
InternalHosts /etc/opendkim/trusted.hosts
''',0o644)
settings={
 'default_transport':'smtp','relay_transport':'smtp',
 'myhostname':'mail.stellavia.com.br','mydomain':'stellavia.com.br','myorigin':'$mydomain','mydestination':'','relayhost':'','relay_domains':'',
 'inet_interfaces':'127.0.0.1,172.31.250.1','inet_protocols':'ipv4','mynetworks':'127.0.0.0/8,172.31.250.2/32',
 'smtpd_client_restrictions':'permit_mynetworks,reject','smtpd_relay_restrictions':'permit_mynetworks,reject',
 'smtpd_sender_restrictions':'check_sender_access regexp:/etc/postfix/lince-senders,reject',
 'smtpd_recipient_restrictions':'reject_non_fqdn_recipient,reject_unknown_recipient_domain',
 'smtpd_tls_mandatory_protocols':'!SSLv2,!SSLv3,!TLSv1,!TLSv1.1','smtp_tls_mandatory_protocols':'!SSLv2,!SSLv3,!TLSv1,!TLSv1.1',
 'smtpd_tls_security_level':'encrypt','smtpd_tls_cert_file':'/etc/postfix/lince-server.crt','smtpd_tls_key_file':'/etc/postfix/lince-server.key',
 'smtp_tls_security_level':'encrypt','smtp_tls_CAfile':'/etc/ssl/certs/ca-certificates.crt','smtp_tls_loglevel':'1',
 'smtpd_milters':'inet:127.0.0.1:8891','non_smtpd_milters':'inet:127.0.0.1:8891','milter_default_action':'tempfail','milter_protocol':'6',
 'message_size_limit':'1048576','smtpd_client_message_rate_limit':'60','smtpd_client_connection_count_limit':'10',
 'maximal_queue_lifetime':'1d','bounce_queue_lifetime':'1h','smtp_helo_name':'$myhostname','smtp_address_preference':'ipv4',
}
for name,value in settings.items():run(['postconf','-e',name+' = '+value])
write('/etc/postfix/lince-senders','/^noreply@stellavia[.]com[.]br$/ OK\n',0o644)
master=pathlib.Path('/etc/postfix/master.cf');s=master.read_text();s=re.sub(r'^smtp\s+inet\s+.*$', '# Public inbound SMTP disabled for send-only Lince.',s,flags=re.M)
if not re.search(r'^2525\s+inet\s+',s,re.M):s+='\n2525 inet n - n - - smtpd\n'
master.write_text(s);master.chmod(0o644)
write('/etc/systemd/system/postfix.service.d/lince.conf','[Unit]\nAfter=docker.service opendkim.service\nRequires=docker.service\n',0o644)
run(['opendkim','-n','-x','/etc/opendkim.conf']);run(['postfix','check']);run(['systemctl','daemon-reload']);run(['systemctl','enable','opendkim','postfix']);run(['systemctl','restart','opendkim']);run(['systemctl','restart','postfix'])
# Public DNS material contains no signing secrets.
public=(keys/(selector+'.txt')).read_text();record=''.join(re.findall(r'"([^\"]*)"',public))
dns=[{'type':'A','name':'mail','value':'179.236.231.140'}, {'type':'TXT','name':'@','value':'v=spf1 ip4:179.236.231.140 -all'}, {'type':'TXT','name':selector+'._domainkey','value':record}, {'type':'TXT','name':'_dmarc','value':'v=DMARC1; p=none; adkim=s; aspf=s'}, {'type':'PTR','name':'179.236.231.140','value':'mail.stellavia.com.br'}]
write(root/'dns-records.json',json.dumps(dns,indent=2),0o644)
env=pathlib.Path('/opt/instagram-api/.env');values={'SMTP_HOST':'172.31.250.1','SMTP_PORT':'2525','SMTP_SECURE':'false','SMTP_TLS_CA_FILE':'/etc/lince-mail/ca.crt','SMTP_FROM':'Lince <noreply@stellavia.com.br>','SMTP_USER':'','SMTP_PASSWORD':''}
lines=[line for line in env.read_text().splitlines() if line.split('=',1)[0] not in values];lines.extend(k+'='+v for k,v in values.items());env.write_text('\n'.join(lines)+'\n');env.chmod(0o600)
print(json.dumps({'configured':True,'endpoint':'172.31.250.1:2525','allowedClient':'172.31.250.2','sender':'noreply@stellavia.com.br','dnsRecords':str(root/'dns-records.json'),'backup':str(backup)}))
