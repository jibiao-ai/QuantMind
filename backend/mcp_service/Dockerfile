# 通用 MCP HTTP 服务镜像：用 PyPI 上的开源社区 MCP 包，以 Streamable HTTP 模式运行。
#   akshare-one-mcp : https://github.com/zwldarren/akshare-one-mcp   (入口命令 akshare-one-mcp)
#   china-stock-mcp : https://github.com/xinkuang/china-stock-mcp    (入口 python -m china_stock_mcp)
# 两者都要求 Python >= 3.12。
FROM python:3.12-slim

ARG PACKAGE=akshare-one-mcp
ARG ENTRY="akshare-one-mcp"
ARG PIP_INDEX=https://pypi.tuna.tsinghua.edu.cn/simple

ENV MCP_ENTRY=${ENTRY} \
    MCP_HOST=0.0.0.0 \
    MCP_PORT=8081 \
    PYTHONUNBUFFERED=1

RUN pip install --no-cache-dir -i ${PIP_INDEX} ${PACKAGE}

EXPOSE 8081

# 用一次真实的 MCP initialize 握手做健康检查（只要端口开着且协议可用就算健康）
HEALTHCHECK --interval=15s --timeout=8s --retries=5 --start-period=40s \
  CMD python -c "import urllib.request,json;r=urllib.request.Request('http://127.0.0.1:'+__import__('os').environ.get('MCP_PORT','8081')+'/mcp',data=json.dumps({'jsonrpc':'2.0','id':1,'method':'initialize','params':{'protocolVersion':'2025-03-26','capabilities':{},'clientInfo':{'name':'hc','version':'1'}}}).encode(),headers={'Content-Type':'application/json','Accept':'application/json, text/event-stream'});urllib.request.urlopen(r,timeout=6)" || exit 1

CMD ["sh", "-c", "exec $MCP_ENTRY --streamable-http --host $MCP_HOST --port $MCP_PORT"]
