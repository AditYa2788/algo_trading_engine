FROM python:3.11-slim

# Create a non-root user for security
RUN groupadd -r synthbull && useradd -r -g synthbull synthbull

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy source code and change ownership
COPY --chown=synthbull:synthbull . .

# Switch to the non-root user
USER synthbull