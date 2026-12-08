FROM python:3.11-slim

WORKDIR /app

# v5.0: 不再依赖 akshare / mootdx / pandas（境外机房上它们的东财函数与通达信选服会卡死服务），
# 仅需 requests，镜像小、构建快。
COPY requirements.txt .
RUN pip install --no-cache-dir -i https://pypi.tuna.tsinghua.edu.cn/simple -r requirements.txt \
    || pip install --no-cache-dir -r requirements.txt

COPY main.py .

EXPOSE 9090

# 多线程服务，/health 不依赖外部数据源，基本瞬时返回
HEALTHCHECK --interval=15s --timeout=8s --retries=5 --start-period=20s \
    CMD python3 -c "import urllib.request; urllib.request.urlopen('http://localhost:9090/health', timeout=6)" || exit 1

CMD ["python3", "-u", "main.py"]
