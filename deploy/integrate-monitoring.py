import pathlib,shutil,json,subprocess,datetime
root=pathlib.Path('/opt/instagram-api');monitor=pathlib.Path('/opt/vps-monitoring')
suffix=datetime.datetime.now().strftime('%Y%m%d%H%M%S')
prom=monitor/'prometheus.yml'
shutil.copy2(prom,root/'backups'/('prometheus-'+suffix+'.yml'))
base=prom.read_text().split('\n# Instagram managed targets')[0]
if '/prometheus/instagram-alerts.yaml' not in base:base='rule_files:\n  - /prometheus/instagram-alerts.yaml\n\n'+base
alerts=monitor/'prometheus-data/instagram-alerts.yaml';shutil.copyfile(root/'observability/alerts.yaml',alerts);alerts.chmod(0o644)
addition='''
# Instagram managed targets
  - job_name: instagram-api
    static_configs:
      - targets: ["instagram-api:3000"]
  - job_name: mongodb
    static_configs:
      - targets: ["instagram-mongodb-exporter:9216"]
  - job_name: services
    metrics_path: /probe
    params:
      module: [http_2xx]
    static_configs:
      - targets:
          - http://instagram-api:3000/health
          - http://instagram-captcha:8080/health
          - http://grafana:3000/api/health
          - http://instagram-loki:3100/ready
          - http://instagram-tempo:3200/ready
          - http://metrics-web:3002/
    relabel_configs:
      - source_labels: [__address__]
        target_label: __param_target
      - source_labels: [__param_target]
        target_label: instance
      - target_label: __address__
        replacement: instagram-blackbox:9115
  - job_name: tcp-services
    metrics_path: /probe
    params:
      module: [tcp_connect]
    static_configs:
      - targets: [mongo:27017, redis:6379]
    relabel_configs:
      - source_labels: [__address__]
        target_label: __param_target
      - source_labels: [__param_target]
        target_label: instance
      - target_label: __address__
        replacement: instagram-blackbox:9115
'''
prom.write_text(base.rstrip()+'\n'+addition)
names=subprocess.check_output(['docker','ps','--format','{{.Names}}']).decode().splitlines()
prometheus=next(n for n in names if n.startswith('vps-monitoring-') and '-prometheus-' in n)
grafana=next(n for n in names if n.startswith('vps-monitoring-') and '-grafana-' in n)
subprocess.run(['docker','exec',prometheus,'promtool','check','config','/etc/prometheus/prometheus.yml'],check=True)
for name,uid,kind,url in [('Instagram Loki','instagram-loki','loki','http://instagram-loki:3100'),('Instagram Tempo','instagram-tempo','tempo','http://instagram-tempo:3200')]:
 dst=monitor/'provisioning/datasources'/(uid+'.yaml')
 dst.write_text('apiVersion: 1\ndatasources:\n  - name: '+name+'\n    uid: '+uid+'\n    type: '+kind+'\n    access: proxy\n    url: '+url+'\n    editable: false\n')
 if kind == 'tempo':
  with dst.open('a') as handle:
   handle.write('    jsonData:\n      tracesToLogsV2:\n        datasourceUid: instagram-loki\n        tags:\n          - key: service.name\n            value: service_name\n        spanStartTimeShift: -1m\n        spanEndTimeShift: 1m\n        filterByTraceID: false\n        filterBySpanID: false\n      nodeGraph:\n        enabled: true\n')
 dst.chmod(0o644)
for source in (root/'observability/grafana/dashboards').glob('*.json'):
 dashboard=json.loads(source.read_text().replace('instagram-prometheus','prometheus'))
 destination=monitor/'dashboards'/source.name
 destination.write_text(json.dumps(dashboard));destination.chmod(0o644)
subprocess.run(['docker','kill','--signal','HUP',prometheus],check=True,stdout=subprocess.DEVNULL)
subprocess.run(['docker','restart',grafana],check=True,stdout=subprocess.DEVNULL)
print('Existing Grafana and Prometheus integrated; original monitoring targets preserved.')
