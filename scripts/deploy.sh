#!/bin/bash
# Production deployment script for INVESTIO

set -e

echo "🚀 Starting INVESTIO production deployment..."

# Configuration
APP_NAME="investio"
DEPLOY_DIR="/var/www/investio"
BACKUP_DIR="/var/backups/investio"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

log_info() {
    echo -e "${GREEN}[INFO]${NC} $1"
}

log_warn() {
    echo -e "${YELLOW}[WARN]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# Check if running as root or with sudo
if [[ $EUID -ne 0 ]]; then
   log_error "This script must be run as root or with sudo"
   exit 1
fi

# Parse arguments
ENVIRONMENT=${1:-production}
BACKUP=true
MIGRATE=true

while [[ $# -gt 0 ]]; do
  case $1 in
    --env)
      ENVIRONMENT="$2"
      shift 2
      ;;
    --no-backup)
      BACKUP=false
      shift
      ;;
    --no-migrate)
      MIGRATE=false
      shift
      ;;
    *)
      shift
      ;;
  esac
done

log_info "Starting deployment to $ENVIRONMENT environment..."

# Create backup directory
mkdir -p "$BACKUP_DIR"

# Backup current deployment if exists
if [ -d "$DEPLOY_DIR" ] && [ "$BACKUP" = true ]; then
    BACKUP_PATH="$BACKUP_DIR/backup_${TIMESTAMP}"
    log_info "Creating backup at $BACKUP_PATH"
    mkdir -p "$BACKUP_PATH"
    cp -r "$DEPLOY_DIR" "$BACKUP_PATH/"
    log_info "Backup created successfully"
fi

# Build the application
log_info "Building application..."
npm run build

# Run database migrations if enabled
if [ "$MIGRATE" = true ]; then
    log_info "Running database migrations..."
    npm run db:migrate
fi

# Create deployment directory
mkdir -p "$DEPLOY_DIR"

# Copy built files
log_info "Copying build artifacts..."
rsync -av --delete out/ "$DEPLOY_DIR/"

# Copy configuration files
log_info "Copying configuration files..."
cp .env.production "$DEPLOY_DIR/.env" 2>/dev/null || log_warn "No .env.production found"
cp -r scripts/ "$DEPLOY_DIR/scripts/" 2>/dev/null || true

# Set permissions
log_info "Setting permissions..."
chown -R www-data:www-data "$DEPLOY_DIR"
chmod -R 755 "$DEPLOY_DIR"
chmod 600 "$DEPLOY_DIR/.env" 2>/dev/null || true

# Restart services
log_info "Restarting services..."
systemctl reload nginx || log_warn "nginx reload failed"
systemctl restart investio-api || log_warn "investio-api restart failed"

# Health check
log_info "Running health checks..."
sleep 5
if curl -f -s http://localhost:3000/api/health > /dev/null; then
    log_info "Health check passed ✓"
else
    log_error "Health check failed!"
    if [ "$BACKUP" = true ] && [ -d "$BACKUP_PATH" ]; then
        log_warn "Rolling back to previous version..."
        rsync -av --delete "$BACKUP_PATH/" "$DEPLOY_DIR/"
        systemctl restart investio-api
        log_error "Deployment rolled back due to health check failure"
        exit 1
    fi
fi

log_info "✅ Deployment completed successfully!"
log_info "Application deployed to $DEPLOY_DIR"
log_info "Backup available at: $BACKUP_PATH"

exit 0